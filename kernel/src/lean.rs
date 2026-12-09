use crate::{
    CheckResult, Diagnostic, ProofState, Reduction, StepTrace, language::Line, runtime, warm,
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{Read, Seek, Write},
    process::{Command, Stdio},
    time::Duration,
};
use wait_timeout::ChildExt;

pub(crate) struct Program {
    lines: Vec<Line>,
    mathlib: bool,
}

impl Program {
    pub(crate) fn new(support_tools: bool, mathlib: bool) -> Self {
        let mut program = Self {
            lines: Vec::new(),
            mathlib,
        };
        program.push("import Init", None);
        if mathlib {
            for module in runtime::MATHLIB_MODULES {
                program.push(&format!("import {module}"), None);
            }
        }
        if support_tools {
            // Keep the complete header and helper prelude identical between
            // interactive proof checks, definitions and declaration lookups.
            // Lean's incremental frontend retains each imported environment.
            for line in concat!(
                "import Lean.Elab.Tactic.Basic\n",
                "import Lean.Meta.PPGoal\n",
                "import Lean.Meta.WHNF\n",
                "import Lean.DocString\n",
                "import Lean.Elab.Command\n",
                "import Lean.Meta.Basic\n",
                "import Lean.Meta.Tactic.Apply\n",
                "import Lean.Meta.Tactic.Assumption\n",
                include_str!("trace.lean"),
                "\n",
                include_str!("declarations.lean"),
            )
            .lines()
            {
                program.push_line(Line {
                    lean: line.into(),
                    source: None,
                    phase: None,
                    display: false,
                });
            }
        }
        if mathlib {
            program.push(
                "open scoped BigOperators
set_option linter.unusedTactic false",
                None,
            );
        }
        program.push(
            "\nset_option autoImplicit false\nset_option maxHeartbeats 200000",
            None,
        );
        program
    }

    pub(crate) fn push(&mut self, lean: &str, source: Option<usize>) {
        self.lines.extend(lean.split('\n').map(|lean| Line {
            lean: lean.to_string(),
            source,
            phase: None,
            display: true,
        }));
    }

    pub(crate) fn push_line(&mut self, line: Line) {
        self.lines.push(line);
    }

    pub(crate) fn source(&self) -> String {
        let mut source = String::new();
        for line in &self.lines {
            source.push_str(&line.lean);
            source.push('\n');
        }
        source
    }

    pub(crate) fn display(&self) -> String {
        self.lines
            .iter()
            .filter(|line| line.display)
            .map(|line| line.lean.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub(crate) fn suggest_applications(
        &mut self,
        line: usize,
        names: &str,
    ) -> Vec<crate::completion::LeanApplication> {
        if let Some(step) = self.lines.iter_mut().find(|step| {
            step.source == Some(line) && step.display && step.lean.trim() == "assumption"
        }) {
            let indent = step.lean.len() - step.lean.trim_start().len();
            step.lean = format!("{:indent$}prooflab_internal_try_rules \"{names}\"", "");
        } else {
            return Vec::new();
        }
        let timeout = Duration::from_secs(if self.mathlib { 45 } else { 18 });
        warm::check(warm::Lane::Full, self.mathlib, &self.source(), timeout)
            .and_then(Result::ok)
            .and_then(|messages| {
                // The unfinished proof can report open goals. Other errors can invalidate its local context.
                if messages.iter().any(|message| {
                    message.severity == "error" && !message.data.starts_with("unsolved goals")
                }) {
                    return None;
                }
                messages.into_iter().find_map(|message| {
                    let origin = message
                        .pos
                        .and_then(|pos| self.lines.get(pos.line.checked_sub(1)?))?;
                    if origin.source != Some(line) || message.severity != "information" {
                        return None;
                    }
                    serde_json::from_str(&message.data).ok()
                })
            })
            .unwrap_or_default()
    }

    pub(crate) fn axioms(&mut self, name: &str) {
        self.push_line(Line {
            lean: format!("#print axioms {name}"),
            source: None,
            phase: Some("axioms"),
            display: false,
        });
    }
}

#[derive(Deserialize)]
struct Position {
    line: usize,
}

#[derive(Deserialize)]
pub(crate) struct Message {
    pub(crate) data: String,
    pos: Option<Position>,
    severity: String,
    #[serde(default)]
    kind: String,
}

#[derive(Deserialize)]
struct TracedGoal {
    text: String,
    shape: String,
}

#[derive(Default)]
struct StepDetails {
    after: Option<Vec<TracedGoal>>,
    reductions: Vec<Reduction>,
    rewrites: Vec<String>,
}

pub(crate) fn verify(
    program: Program,
    result: &mut CheckResult,
    definition: bool,
    lane: Option<warm::Lane>,
) {
    let timeout = Duration::from_secs(if program.mathlib { 45 } else { 18 });
    let live = lane.and_then(|lane| warm::check(lane, program.mathlib, &program.source(), timeout));
    let execution = match live {
        Some(result) => result.map(|messages| {
            let success = !messages.iter().any(|message| message.severity == "error");
            Execution {
                messages,
                success,
                stderr: String::new(),
            }
        }),
        None => run(&program, timeout),
    };
    if let Err(message) =
        execution.and_then(|execution| inspect_output(program, result, definition, execution))
    {
        result.status = "unavailable";
        result
            .diagnostics
            .push(Diagnostic::new(1, "error", "Lean 4", message));
    }
}

struct Execution {
    messages: Vec<Message>,
    success: bool,
    stderr: String,
}

fn run(program: &Program, timeout: Duration) -> Result<Execution, String> {
    let directory = tempfile::tempdir().map_err(io_error)?;
    let mut source = tempfile::tempfile().map_err(io_error)?;
    let mut output = tempfile::tempfile().map_err(io_error)?;
    let mut errors = tempfile::tempfile().map_err(io_error)?;
    for line in &program.lines {
        writeln!(source, "{}", line.lean).map_err(io_error)?;
    }
    source.rewind().map_err(io_error)?;
    let mut command = if program.mathlib {
        if !runtime::mathlib_runtime_ready() {
            return Err("This book needs the Mathlib runtime. Install it from the book library or configure PROOFLAB_MATHLIB_PROJECT.".into());
        }
        let mut command = Command::new(runtime::lean_executable("lake"));
        command
            .args(["env", "lean"])
            .current_dir(runtime::mathlib_project().unwrap());
        command
    } else {
        let mut command = Command::new(runtime::lean_executable("lean"));
        command.current_dir(directory.path());
        command
    };
    let mut child = command
        .args(["--json", "--stdin", "-j", "1", "-M", "4096"])
        .stdin(Stdio::from(source))
        .stdout(Stdio::from(output.try_clone().map_err(io_error)?))
        .stderr(Stdio::from(errors.try_clone().map_err(io_error)?))
        .spawn()
        .map_err(|error| {
            format!("Could not start Lean 4. Install it with Elan or set PROOFLAB_LEAN. {error}")
        })?;
    let status = match child.wait_timeout(timeout).map_err(io_error)? {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "Lean took more than {} seconds to respond.",
                timeout.as_secs()
            ));
        }
    };
    output.rewind().map_err(io_error)?;
    errors.rewind().map_err(io_error)?;
    let mut stdout = String::new();
    let mut stderr = String::new();
    output
        .take(8_000_000)
        .read_to_string(&mut stdout)
        .map_err(io_error)?;
    errors
        .take(16_384)
        .read_to_string(&mut stderr)
        .map_err(io_error)?;
    let messages = stdout
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect();
    Ok(Execution {
        messages,
        success: status.success(),
        stderr,
    })
}

fn inspect_output(
    program: Program,
    result: &mut CheckResult,
    definition: bool,
    execution: Execution,
) -> Result<(), String> {
    let mut has_error = false;
    let mut open = false;
    let mut trusted = false;
    let mut fallback = None;
    let mut trace = HashMap::<usize, StepDetails>::new();
    let mut scopes = HashMap::new();
    for message in execution.messages {
        let origin = message
            .pos
            .and_then(|pos| pos.line.checked_sub(1))
            .and_then(|line| program.lines.get(line));
        let line = origin.and_then(|origin| origin.source).unwrap_or(1);
        let phase = origin.and_then(|origin| origin.phase);
        let depth = origin.map_or(1, |origin| {
            (origin.lean.len() - origin.lean.trim_start().len()) / 2
        });
        if phase == Some("axioms") && message.severity == "information" {
            trusted = approved_axioms(&message.data);
            continue;
        }
        if message.severity == "information" && origin.and_then(|row| row.source).is_some() {
            match phase {
                Some("scope_end") => {
                    if let Ok(goals) = serde_json::from_str::<Vec<TracedGoal>>(&message.data) {
                        scopes.insert(line, goals.is_empty());
                    }
                    continue;
                }
                Some("step") => {
                    trace.entry(line).or_default().after = serde_json::from_str(&message.data).ok();
                    continue;
                }
                Some("reduction") => {
                    trace.entry(line).or_default().reductions =
                        serde_json::from_str(&message.data).unwrap_or_default();
                    continue;
                }
                _ if message.kind == "trace" => {
                    let rewrites = message
                        .data
                        .split("[Meta.Tactic.simp.rewrite] ")
                        .skip(1)
                        .filter(|step| step.contains("==>") && !step.contains("perm rejected"))
                        .take(12)
                        .map(|step| step.trim().chars().take(1800).collect());
                    trace.entry(line).or_default().rewrites.extend(rewrites);
                }
                _ => {}
            }
        }
        if let Some(phase) = phase
            && phase != "axioms"
            && message.severity == "information"
            && message.data.contains('⊢')
        {
            result.states.push(ProofState {
                line,
                depth,
                text: message.data,
                phase,
            });
            continue;
        }
        if message.severity == "error"
            && message.data.starts_with("unsolved goals")
            && origin.is_some_and(|line| line.source.is_some())
        {
            open = true;
            let text = message.data["unsolved goals".len()..].trim();
            if !text.is_empty() {
                fallback = Some(ProofState {
                    line,
                    depth: 1,
                    text: text.to_string(),
                    phase: "final",
                });
            }
            continue;
        }
        let severity = match message.severity.as_str() {
            "error" => {
                has_error = true;
                "error"
            }
            "warning" => "warning",
            _ => continue,
        };
        let data = if origin.is_some_and(|origin| origin.source.is_none()) {
            format!("Deck context: {}", message.data)
        } else {
            message.data
        };
        result
            .diagnostics
            .push(Diagnostic::new(line, severity, "Lean 4", data));
    }
    if !result
        .states
        .iter()
        .any(|state| matches!(state.phase, "final" | "subgoal"))
        && let Some(state) = fallback
    {
        result.states.push(state);
    }
    if !has_error && !open && (!execution.success || !trusted) {
        if !execution.success && !execution.stderr.trim().is_empty() {
            return Err(execution.stderr.trim().to_string());
        }
        has_error = true;
        result.diagnostics.push(Diagnostic::new(
            1,
            "error",
            "Lean 4",
            "The declaration could not be certified with the supported axioms.",
        ));
    }
    result.status = if has_error {
        "error"
    } else if open {
        "open"
    } else if definition {
        "definition"
    } else {
        "verified"
    };
    if result.status == "open"
        && !result
            .diagnostics
            .iter()
            .any(|message| message.source == "Local model")
    {
        let last = result
            .states
            .iter()
            .rev()
            .find(|state| matches!(state.phase, "final" | "subgoal"))
            .map_or(1, |state| state.line);
        result.diagnostics.push(Diagnostic::new(
            last,
            "info",
            "Lean 4",
            "The proof still has an open goal.",
        ));
    }
    result.states.sort_by_key(|state| state.line);
    let failed_line = result
        .diagnostics
        .iter()
        .filter(|item| item.severity == "error")
        .map(|item| item.line)
        .min();
    for goal in &mut result.subgoals {
        goal.closed = scopes
            .get(&goal.line)
            .copied()
            .filter(|closed| !closed || failed_line.is_none_or(|line| line > goal.end_line));
    }
    let mut tactics = HashMap::<usize, Vec<&str>>::new();
    for row in &program.lines {
        if let Some(line) = row.source
            && row.display
            && row.lean.starts_with("  ")
        {
            tactics.entry(line).or_default().push(row.lean.trim_start());
        }
    }
    for state in result.states.iter().filter(|state| state.phase == "before") {
        if failed_line.is_some_and(|line| state.line >= line) {
            continue;
        }
        if let Some(step) = trace.remove(&state.line)
            && let Some(after) = step.after
            && let Some(tactic) = tactics.remove(&state.line)
        {
            result.steps.push(StepTrace {
                line: state.line,
                tactic: tactic.join("\n"),
                before: state.text.clone(),
                goal_shapes: after.iter().map(|goal| goal.shape.clone()).collect(),
                after: after.into_iter().map(|goal| goal.text).collect(),
                reductions: step.reductions,
                rewrites: step.rewrites,
            });
        }
    }
    Ok(())
}

fn approved_axioms(message: &str) -> bool {
    if message.ends_with("does not depend on any axioms") {
        return true;
    }
    message
        .split_once("depends on axioms: [")
        .and_then(|(_, list)| list.strip_suffix(']'))
        .is_some_and(|list| {
            list.split(',')
                .all(|axiom| matches!(axiom.trim(), "propext" | "Classical.choice" | "Quot.sound"))
        })
}

fn io_error(error: std::io::Error) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_initializes_each_new_import_header() {
        let timeout = Duration::from_secs(18);
        let first = "import Init\n#check Nat\n";
        let traced = "import Lean.Elab.Tactic.Basic\n#check Nat\n";
        let Some(messages) = warm::check(warm::Lane::Goals, false, first, timeout) else {
            return; // Lean is an optional external dependency of the Rust tests.
        };

        fn assert_nat(messages: Result<Vec<Message>, String>) {
            let messages = messages.expect("Lean responded");
            let errors: Vec<_> = messages
                .iter()
                .filter(|message| message.severity == "error")
                .map(|message| &message.data)
                .collect();
            assert!(errors.is_empty(), "{errors:?}");
            assert!(
                messages
                    .iter()
                    .any(|message| message.data.contains("Nat : Type"))
            );
        }

        assert_nat(messages);
        for program in [traced, first, traced] {
            assert_nat(
                warm::check(warm::Lane::Goals, false, program, timeout)
                    .expect("worker stayed available"),
            );
        }
    }
}
