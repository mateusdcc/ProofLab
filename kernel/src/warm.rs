//! Persistent Lean frontends for latency-sensitive editors. The JSON CLI still
//! supports one-shot checking and can fall back when the worker is unavailable.
use crate::{lean::Message, runtime};
use std::{
    io::{BufRead, BufReader, Read, Seek, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{LazyLock, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use wait_timeout::ChildExt;

const MAX_REPLY: u64 = 8_000_000;
const MAX_CHECKS: u16 = 512;
// This is a soft resident-memory threshold checked between requests. Lean's
// own memory limit also applies while it is elaborating a program.
const RESIDENT_LIMIT_KIB: u64 = 3_072 * 1024;
const IDLE_TIMEOUTS: [Duration; 2] = [Duration::from_secs(60), Duration::from_secs(15)];

#[derive(Clone, Copy)]
pub(crate) enum Lane {
    Goals,
    Full,
}

struct Slot {
    worker: Option<Worker>,
    failed_start: [Option<Instant>; 2],
}

impl Slot {
    const fn new() -> Self {
        Self {
            worker: None,
            failed_start: [None; 2],
        }
    }
}

static WORKERS: [Mutex<Slot>; 2] = [Mutex::new(Slot::new()), Mutex::new(Slot::new())];
static REAPER: LazyLock<()> = LazyLock::new(|| {
    thread::spawn(|| {
        loop {
            thread::sleep(Duration::from_secs(5));
            for (slot, idle) in WORKERS.iter().zip(IDLE_TIMEOUTS) {
                if let Ok(mut slot) = slot.try_lock()
                    && slot.worker.as_mut().is_some_and(|worker| {
                        worker.last_used.elapsed() >= idle || worker.resident_limit_exceeded()
                    })
                {
                    slot.worker = None;
                }
            }
        }
    });
});

pub(crate) fn check(
    lane: Lane,
    mathlib: bool,
    program: &str,
    timeout: Duration,
) -> Option<Result<Vec<Message>, String>> {
    LazyLock::force(&REAPER);
    // Mathlib environments dominate memory. Share one worker for both kinds
    // of Mathlib checks. Core checks can still keep goal updates independent.
    let pool = usize::from(!mathlib && matches!(lane, Lane::Full));
    if mathlib && let Ok(mut background) = WORKERS[1].try_lock() {
        background.worker = None;
    }
    let mut slot = WORKERS[pool].lock().ok()?;
    let runtime = usize::from(mathlib);
    if slot.failed_start[runtime].is_some_and(|failed| failed.elapsed() < Duration::from_secs(5)) {
        return None;
    }
    let header = import_header(program);
    if slot
        .worker
        .as_ref()
        .is_some_and(|worker| worker.mathlib != mathlib || worker.header != header)
    {
        // Some Lean versions keep imported regions alive even after replacing
        // the frontend snapshot. A worker never loads a second import header.
        slot.worker = None;
    }
    let starting = slot.worker.is_none();
    if starting {
        slot.worker = Worker::start(mathlib, header, timeout);
        if slot.worker.is_none() {
            slot.failed_start[runtime] = Some(Instant::now());
        }
    }
    let worker = slot.worker.as_mut()?;
    match worker.check(program, timeout) {
        Ok(messages) => {
            if worker.checks >= MAX_CHECKS {
                slot.worker = None;
            }
            Some(Ok(messages))
        }
        Err(mpsc::RecvTimeoutError::Timeout) => {
            slot.worker = None;
            Some(Err(format!(
                "Lean took more than {} seconds to respond.",
                timeout.as_secs()
            )))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            slot.worker = None;
            if starting {
                slot.failed_start[runtime] = Some(Instant::now());
            }
            None
        }
    }
}

fn import_header(program: &str) -> &str {
    let length = program
        .split_inclusive('\n')
        .take_while(|line| line.starts_with("import "))
        .map(str::len)
        .sum();
    &program[..length]
}

struct Worker {
    child: Child,
    mathlib: bool,
    header: String,
    checks: u16,
    sampled_checks: u16,
    last_used: Instant,
    send: mpsc::Sender<Vec<u8>>,
    receive: mpsc::Receiver<Vec<Message>>,
    script: Option<tempfile::NamedTempFile>,
}

impl Worker {
    fn start(mathlib: bool, header: &str, timeout: Duration) -> Option<Self> {
        let mut script = tempfile::Builder::new()
            .prefix("ProofLabWorker")
            .suffix(".lean")
            .tempfile()
            .ok()?;
        script.write_all(include_bytes!("worker.lean")).ok()?;
        let mut command = if mathlib {
            mathlib_command(timeout)?
        } else {
            Command::new(runtime::lean_executable("lean"))
        };
        let mut child = command
            .current_dir(std::env::temp_dir())
            .args(["-j", "1", "-M", "4096", "--run"])
            .arg(script.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut input = child.stdin.take()?;
        let output = child.stdout.take()?;
        let (send, requests) = mpsc::channel::<Vec<u8>>();
        let (replies, receive) = mpsc::channel();
        thread::spawn(move || {
            for request in requests {
                if input
                    .write_all(&request)
                    .and_then(|()| input.write_all(b"\n"))
                    .is_err()
                {
                    break;
                }
            }
        });
        thread::spawn(move || {
            let mut output = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                let read = (&mut output)
                    .take(MAX_REPLY + 1)
                    .read_until(b'\n', &mut line);
                if !matches!(read, Ok(bytes) if bytes > 0 && bytes as u64 <= MAX_REPLY) {
                    break;
                }
                let Ok(messages) = serde_json::from_slice(&line) else {
                    break;
                };
                if replies.send(messages).is_err() {
                    break;
                }
            }
        });
        Some(Self {
            child,
            mathlib,
            header: header.into(),
            checks: 0,
            sampled_checks: 0,
            last_used: Instant::now(),
            send,
            receive,
            script: Some(script),
        })
    }

    fn check(
        &mut self,
        program: &str,
        timeout: Duration,
    ) -> Result<Vec<Message>, mpsc::RecvTimeoutError> {
        let source =
            serde_json::to_vec(program).map_err(|_| mpsc::RecvTimeoutError::Disconnected)?;
        self.send
            .send(source)
            .map_err(|_| mpsc::RecvTimeoutError::Disconnected)?;
        let messages = self.receive.recv_timeout(timeout)?;
        self.script = None;
        self.checks += 1;
        self.last_used = Instant::now();
        Ok(messages)
    }
    fn resident_limit_exceeded(&mut self) -> bool {
        if self.checks == self.sampled_checks {
            return false;
        }
        self.sampled_checks = self.checks;
        resident_kib(self.child.id()).is_some_and(|kib| kib >= RESIDENT_LIMIT_KIB)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(target_os = "linux")]
fn resident_kib(pid: u32) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    status
        .lines()
        .find_map(|line| line.strip_prefix("VmRSS:"))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

#[cfg(target_os = "macos")]
fn resident_kib(pid: u32) -> Option<u64> {
    let output = Command::new("/bin/ps")
        .args(["-o", "rss=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    std::str::from_utf8(&output.stdout)
        .ok()?
        .trim()
        .parse()
        .ok()
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn resident_kib(_pid: u32) -> Option<u64> {
    None
}

fn mathlib_command(timeout: Duration) -> Option<Command> {
    let project = runtime::mathlib_project()?;
    if !runtime::mathlib_runtime_ready() {
        return None;
    }
    // Resolve Lake's environment once and own the Lean child directly, so a
    // timed-out worker can be terminated without leaving a child of Lake behind.
    let mut environment = tempfile::tempfile().ok()?;
    let mut lake = Command::new(runtime::lean_executable("lake"))
        .arg("env")
        .current_dir(project)
        .stdout(Stdio::from(environment.try_clone().ok()?))
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    match lake.wait_timeout(timeout) {
        Ok(Some(status)) if status.success() => {}
        Ok(Some(_)) => return None,
        _ => {
            let _ = lake.kill();
            let _ = lake.wait();
            return None;
        }
    }
    environment.rewind().ok()?;
    let mut text = String::new();
    environment.take(MAX_REPLY).read_to_string(&mut text).ok()?;
    let variables = text
        .lines()
        .filter_map(|line| line.split_once('='))
        .collect::<Vec<_>>();
    let sysroot = variables
        .iter()
        .find(|(name, _)| *name == "LEAN_SYSROOT")?
        .1;
    let binary = if cfg!(windows) { "lean.exe" } else { "lean" };
    let mut command = Command::new(PathBuf::from(sysroot).join("bin").join(binary));
    command.envs(variables);
    Some(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lean::Program;

    #[test]
    fn declaration_lookup_reuses_check_environment() {
        let timeout = Duration::from_secs(18);
        let mut proof = Program::new(true, false);
        proof.push("theorem witness : True := by trivial", None);
        let Some(checked) = check(Lane::Full, false, &proof.source(), timeout) else {
            return; // Lean is an optional external dependency of the Rust tests.
        };
        checked.expect("Lean checked the proof");
        let worker_id = || {
            WORKERS[1]
                .lock()
                .unwrap()
                .worker
                .as_ref()
                .unwrap()
                .child
                .id()
        };
        let pid = worker_id();

        let mut lookup = Program::new(true, false);
        lookup.push("#prooflab_lookup \"Nat.succ\" exact", None);
        let messages = check(Lane::Full, false, &lookup.source(), timeout)
            .expect("Lean worker available")
            .expect("Lean responded to declaration lookup");
        assert!(
            messages
                .iter()
                .any(|message| message.data.contains("\"Nat.succ\""))
        );
        assert_eq!(worker_id(), pid);
    }
}
