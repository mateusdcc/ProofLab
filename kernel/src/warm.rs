//! Persistent Lean frontends for latency-sensitive editors. The JSON CLI still
//! supports one-shot checking and can fall back when the worker is unavailable.
use crate::{lean::Message, runtime};
use std::{
    io::{BufRead, BufReader, Read, Seek, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    thread,
    time::Duration,
};
use wait_timeout::ChildExt;

const MAX_REPLY: u64 = 8_000_000;

#[derive(Clone, Copy)]
pub(crate) enum Lane {
    Goals,
    Full,
    Assist,
    Declarations,
}

enum Slot {
    Empty,
    Ready(Worker),
    Unsupported,
}

static WORKERS: [[Mutex<Slot>; 4]; 2] = [
    [
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
    ],
    [
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
        Mutex::new(Slot::Empty),
    ],
];

pub(crate) fn check(
    lane: Lane,
    mathlib: bool,
    program: &str,
    timeout: Duration,
) -> Option<Result<Vec<Message>, String>> {
    let lane = match lane {
        Lane::Goals => 0,
        Lane::Full => 1,
        Lane::Assist => 2,
        Lane::Declarations => 3,
    };
    let mut slot = WORKERS[usize::from(mathlib)][lane].lock().ok()?;
    let starting = matches!(*slot, Slot::Empty);
    if starting {
        *slot = Worker::start(mathlib, timeout)
            .map(Slot::Ready)
            .unwrap_or(Slot::Unsupported);
    }
    let Slot::Ready(worker) = &mut *slot else {
        return None;
    };
    match worker.check(program, timeout) {
        Ok(messages) => Some(Ok(messages)),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            *slot = Slot::Empty;
            Some(Err(format!(
                "Lean took more than {} seconds to respond.",
                timeout.as_secs()
            )))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            *slot = if starting {
                Slot::Unsupported
            } else {
                Slot::Empty
            };
            None
        }
    }
}

struct Worker {
    child: Child,
    send: mpsc::Sender<Vec<u8>>,
    receive: mpsc::Receiver<Vec<Message>>,
    script: Option<tempfile::NamedTempFile>,
}

impl Worker {
    fn start(mathlib: bool, timeout: Duration) -> Option<Self> {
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
        Ok(messages)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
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
