mod completion;
mod contextual;
mod declarations;
mod inline;
mod language;
mod lean;
mod model;
mod rules;
mod runtime;
mod warm;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub use completion::{ArgumentCompletion, ArgumentRequest, argument_completion};
pub use declarations::Declaration;
pub use inline::{InlineRequest, inline_completion};
pub use language::lint;
pub use runtime::{install_mathlib_runtime, mathlib_runtime_ready};

#[derive(Clone, Debug, Deserialize)]
pub struct CheckRequest {
    pub deck: String,
    pub active: String,
    pub proof: String,
    #[serde(default)]
    pub proofs: HashMap<String, String>,
    #[serde(default)]
    pub use_model: bool,
    #[serde(default = "default_trace_steps")]
    pub trace_steps: bool,
    #[serde(default)]
    pub live_goals: bool,
}

fn default_trace_steps() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize)]
struct Deck {
    #[serde(default)]
    runtime: Runtime,
    entries: Vec<Entry>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Runtime {
    #[default]
    Core,
    Mathlib,
}

#[derive(Clone, Debug, Deserialize)]
struct Entry {
    id: String,
    kind: String,
    goal: Option<String>,
    signature: Option<String>,
    value: Option<String>,
    symbol: Option<String>,
    #[serde(default)]
    variables: Vec<Binder>,
    #[serde(default)]
    hypotheses: Vec<Binder>,
    #[serde(default)]
    proof: String,
    #[serde(default)]
    library: bool,
}

impl Entry {
    fn proof_for<'a>(&'a self, drafts: &'a HashMap<String, String>) -> &'a str {
        if self.library {
            &self.proof
        } else {
            drafts.get(&self.id).unwrap_or(&self.proof)
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct Binder {
    id: String,
    #[serde(rename = "type")]
    ty: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Diagnostic {
    pub line: usize,
    pub severity: &'static str,
    pub source: &'static str,
    pub message: String,
}

impl Diagnostic {
    fn new(
        line: usize,
        severity: &'static str,
        source: &'static str,
        message: impl Into<String>,
    ) -> Self {
        Self {
            line,
            severity,
            source,
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Subgoal {
    label: String,
    target: String,
    line: usize,
    depth: usize,
    case: bool,
    end_line: usize,
    closed: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct CheckResult {
    status: &'static str,
    lean: String,
    diagnostics: Vec<Diagnostic>,
    states: Vec<ProofState>,
    steps: Vec<StepTrace>,
    subgoals: Vec<Subgoal>,
    translated: usize,
}

#[derive(Debug, Serialize)]
struct ProofState {
    line: usize,
    depth: usize,
    text: String,
    phase: &'static str,
}

#[derive(Debug, Serialize, Deserialize)]
struct Reduction {
    rule: String,
    expression: String,
}

#[derive(Debug, Serialize)]
struct StepTrace {
    line: usize,
    tactic: String,
    before: String,
    after: Vec<String>,
    goal_shapes: Vec<String>,
    reductions: Vec<Reduction>,
    rewrites: Vec<String>,
}

pub fn check(request: &CheckRequest) -> CheckResult {
    check_with(request, None)
}

/// Interactive callers reuse a Lean process with incremental command snapshots.
pub fn check_warm(request: &CheckRequest) -> CheckResult {
    let lane = if request.live_goals {
        warm::Lane::Goals
    } else {
        warm::Lane::Full
    };
    check_with(request, Some(lane))
}

fn check_with(request: &CheckRequest, lane: Option<warm::Lane>) -> CheckResult {
    let run = || -> Result<CheckResult, String> {
        let mut model = model::Model::new(request.use_model);
        let result = check_inner(request, &mut model, lane)?;
        let repair = model.review(&result);
        if request.use_model
            && let Some(feedback) = repair
        {
            let mut model = model::Model::new(true).with_feedback(Some(feedback));
            let repaired = check_inner(request, &mut model, lane)?;
            model.review(&repaired);
            return Ok(repaired);
        }
        Ok(result)
    };
    run().unwrap_or_else(|message| CheckResult {
        status: "error",
        lean: String::new(),
        diagnostics: vec![Diagnostic::new(1, "error", "ProofScript", message)],
        states: Vec::new(),
        steps: Vec::new(),
        subgoals: Vec::new(),
        translated: 0,
    })
}

fn check_inner(
    request: &CheckRequest,
    model: &mut model::Model,
    lane: Option<warm::Lane>,
) -> Result<CheckResult, String> {
    let (program, mut result, definition) = compile_check(request, model, lane.is_some())?;
    if result
        .diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == "error")
    {
        return Ok(result);
    }
    lean::verify(program, &mut result, definition, lane);
    for case in result.subgoals.iter_mut().filter(|goal| goal.case) {
        if let Some(target) = result
            .states
            .iter()
            .find(|state| {
                state.line == case.line && state.phase == "before" && state.depth == case.depth + 1
            })
            .and_then(|state| {
                state
                    .text
                    .split_once("\n⊢ ")
                    .map(|(_, target)| target)
                    .or_else(|| state.text.strip_prefix("⊢ "))
            })
        {
            case.target = target.to_string();
        }
    }
    if result.status == "verified"
        && result
            .diagnostics
            .iter()
            .any(|message| message.source == "Local model")
    {
        result.status = "open";
    }
    Ok(result)
}

fn compile_check(
    request: &CheckRequest,
    model: &mut model::Model,
    warm: bool,
) -> Result<(lean::Program, CheckResult, bool), String> {
    if request.deck.len() > 1_048_576 || request.proof.len() > 65_536 {
        return Err("The deck or proof exceeds the supported size.".into());
    }
    let deck: Deck = toml::from_str(&request.deck).map_err(|err| err.to_string())?;
    let mut ids = HashSet::new();
    let mut symbols = HashSet::new();
    for entry in &deck.entries {
        if !language::identifier(&entry.id) || !ids.insert(&entry.id) {
            return Err(format!(
                "Invalid or repeated entry identifier: {}",
                entry.id
            ));
        }
        if !matches!(
            entry.kind.as_str(),
            "definition" | "theorem" | "proposition"
        ) {
            return Err(format!("Unknown entry kind: {}", entry.kind));
        }
        if let Some(symbol) = &entry.symbol
            && (entry.kind != "definition"
                || !language::identifier(symbol)
                || !symbol
                    .as_bytes()
                    .first()
                    .is_some_and(u8::is_ascii_uppercase)
                || !symbols.insert(symbol))
        {
            return Err(format!("Invalid or repeated mathematical symbol: {symbol}"));
        }
    }
    let index = deck
        .entries
        .iter()
        .position(|entry| entry.id == request.active)
        .ok_or_else(|| "The selected entry is missing.".to_string())?;
    let active = &deck.entries[index];
    let explain = request.trace_steps && active.kind != "definition";
    let mathlib = deck.runtime == Runtime::Mathlib;
    let mut program = lean::Program::new(explain || warm, mathlib);
    let mut diagnostics = Vec::new();
    let mut subgoals = Vec::new();
    let mut needed = HashSet::new();
    if active.kind != "definition" {
        gather_dependencies(
            &request.proof,
            &deck.entries[..index],
            &request.proofs,
            &mut needed,
        );
    }
    let mut available = HashMap::new();
    for (i, entry) in deck.entries.iter().take(index + 1).enumerate() {
        let is_active = i == index;
        if entry.kind == "definition" {
            let signature = entry
                .signature
                .as_deref()
                .ok_or_else(|| format!("{} needs a signature.", entry.id))?;
            let value = entry
                .value
                .as_deref()
                .ok_or_else(|| format!("{} needs a value.", entry.id))?;
            let signature = language::term(signature)?;
            let value = language::term(value)?;
            let lean_name = format!("prooflab_{}", entry.id);
            let declaration = if mathlib { "noncomputable def" } else { "def" };
            program.push(
                &format!("{declaration} {lean_name} {signature} := ({value})"),
                None,
            );
            if let Some(symbol) = &entry.symbol {
                program.push(&format!("local notation \"{symbol}\" => {lean_name}"), None);
            }
            available.insert(
                entry.id.clone(),
                language::Reference {
                    lean: lean_name,
                    ty: signature,
                    kind: "definition",
                },
            );
            continue;
        }
        if !is_active && !needed.contains(&entry.id) {
            continue;
        }
        let mut scope = available.clone();
        let mut binders = String::new();
        let mut local = HashSet::new();
        for (binder, kind) in entry
            .variables
            .iter()
            .map(|binder| (binder, "variable"))
            .chain(entry.hypotheses.iter().map(|binder| (binder, "hypothesis")))
        {
            if !language::identifier(&binder.id) || !local.insert(&binder.id) {
                return Err(format!("Invalid or repeated binder: {}", binder.id));
            }
            let ty = language::term(&binder.ty)?;
            binders.push_str(&format!(" ({} : {})", binder.id, ty));
            scope.insert(
                binder.id.clone(),
                language::Reference {
                    lean: binder.id.clone(),
                    ty,
                    kind,
                },
            );
        }
        let target = language::term(
            entry
                .goal
                .as_deref()
                .ok_or_else(|| format!("{} needs a goal.", entry.id))?,
        )?;
        program.push(
            &format!("theorem prooflab_{}{binders} : ({target}) := by", entry.id),
            is_active.then_some(1),
        );
        let source = if is_active {
            &request.proof
        } else {
            entry.proof_for(&request.proofs)
        };
        model.set_active(is_active);
        let mut output = language::compile(
            source,
            scope,
            &target,
            model,
            is_active,
            explain && is_active,
        );
        if !is_active && !output.diagnostics.is_empty() {
            return Err(format!(
                "Check the earlier proposition [{}] before using it.",
                entry.id
            ));
        }
        for line in output.lines {
            program.push_line(line);
        }
        if is_active {
            diagnostics.append(&mut output.diagnostics);
            subgoals.append(&mut output.subgoals);
        }
        available.insert(
            entry.id.clone(),
            language::Reference {
                lean: format!("prooflab_{}", entry.id),
                ty: format!("{binders} : {target}"),
                kind: "theorem",
            },
        );
    }
    program.axioms(&format!("prooflab_{}", active.id));
    let result = CheckResult {
        status: "error",
        lean: program.display(),
        diagnostics,
        states: Vec::new(),
        steps: Vec::new(),
        subgoals,
        translated: model.translated,
    };
    Ok((program, result, active.kind == "definition"))
}

fn gather_dependencies(
    source: &str,
    earlier: &[Entry],
    proofs: &HashMap<String, String>,
    needed: &mut HashSet<String>,
) {
    for (i, entry) in earlier.iter().enumerate() {
        if entry.kind != "definition"
            && language::uses_reference(source, &entry.id)
            && needed.insert(entry.id.clone())
        {
            let proof = entry.proof_for(proofs);
            gather_dependencies(proof, &earlier[..i], proofs, needed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_evidence_leaves_sibling_goals_open() {
        if !std::process::Command::new(runtime::lean_executable("lean"))
            .arg("--version")
            .output()
            .is_ok_and(|output| output.status.success())
        {
            return;
        }
        let request = CheckRequest {
            deck: r#"
[[entries]]
id = "identity"
kind = "theorem"
variables = [{ id = "P", type = "Prop" }]
goal = "P → P"
proof = "Introduce hypothesis.\nUse [hypothesis]."
library = true

[[entries]]
id = "paired"
kind = "theorem"
variables = [{ id = "P", type = "Prop" }]
hypotheses = [{ id = "evidence", type = "P" }]
goal = "P ∧ P"
"#
            .into(),
            active: "paired".into(),
            proof: "Split.\nApply [identity] using [evidence].".into(),
            proofs: HashMap::new(),
            use_model: false,
            trace_steps: true,
            live_goals: true,
        };
        let result = check_warm(&request);
        assert_eq!(result.status, "open", "{:?}", result.diagnostics);
        assert_eq!(result.steps.last().unwrap().after.len(), 1);
    }
}
