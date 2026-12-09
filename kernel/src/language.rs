use crate::{Diagnostic, Subgoal, model::Model};
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

static IDENTIFIER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9_]*$").unwrap());
static IMPLICIT_PRODUCT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b([0-9]+)([\p{L}α-ωΑ-Ω][\p{L}\p{N}_']*)").unwrap());
static FORBIDDEN_TERM_WORD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(by|sorry|admit|unsafe|axiom|opaque|theorem|def|example|set_option|run_tac|implemented_by|extern|eval|prooflab_internal[A-Za-z0-9_]*)\b").unwrap()
});
static SUBGOAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^to show \[([A-Za-z][A-Za-z0-9_]*)\]:\s*(.+)$").unwrap());
static FROM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^from ((?:\[[A-Za-z][A-Za-z0-9_]*\](?:,?\s+|\s*,\s*)?)+),\s*(.+)$").unwrap()
});
static REFERENCE_WITHOUT_COMMA: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^from (\[[A-Za-z][A-Za-z0-9_]*\])\s+(we have .+)$").unwrap());
static INLINE_CONCLUSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i),\s*therefore,\s*algebraically,\s*").unwrap());
static SPACED_PRODUCT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(^|[=:+*/%^<>,(≤≥≠∧∨¬→-][ \t]*)([0-9]+)[ \t]+(\p{L})\b").unwrap()
});
static REFERENCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[([A-Za-z][A-Za-z0-9_]*)\]").unwrap());
static THEREFORE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^therefore,\s*([^,]+),\s*(.+)$").unwrap());
static WITH_REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(use|exact|apply|unfold) \[([A-Za-z][A-Za-z0-9_]*)\](?: with (.+))?$")
        .unwrap()
});
static APPLY_USING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^apply \[([A-Za-z][A-Za-z0-9_]*)\](?: with (.+?))? using (\[[A-Za-z][A-Za-z0-9_]*\](?:,\s*\[[A-Za-z][A-Za-z0-9_]*\])*)$")
        .unwrap()
});
static DEFINE_LOCAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^define \[([A-Za-z][A-Za-z0-9_]*)\](?:\s*:\s*(.+?))?\s*:=\s*(.+)$").unwrap()
});
static EXTENSIONALITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^extensionally as ([A-Za-z][A-Za-z0-9_]*)$").unwrap());
static UNFOLD_IN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^unfold \[([A-Za-z][A-Za-z0-9_]*)\] in \[([A-Za-z][A-Za-z0-9_]*)\]$").unwrap()
});
static LAMBDA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"λ\s+").unwrap());
static USE_LEAN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^use lean ([A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z_][A-Za-z0-9_']*)*)(?: with (.+))?$",
    )
    .unwrap()
});
static TAKE_APART: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^take \[([A-Za-z][A-Za-z0-9_]*)\] apart as ([A-Za-z][A-Za-z0-9_]*),\s*([A-Za-z][A-Za-z0-9_]*)$").unwrap()
});

static INTRODUCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^introduce ([A-Za-z][A-Za-z0-9_]*)$").unwrap());

static INDUCT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^induct on ([A-Za-z][A-Za-z0-9_]*)$").unwrap());
static SUCCESSOR_CASE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^case successor as ([A-Za-z][A-Za-z0-9_]*),\s*\[([A-Za-z][A-Za-z0-9_]*)\]:$")
        .unwrap()
});
static CASES_ON: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^cases on \[([A-Za-z][A-Za-z0-9_]*)\]$").unwrap());
static NAMED_CASE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^case (left|right|forward|backward)(?: as \[([A-Za-z][A-Za-z0-9_]*)\])?:$")
        .unwrap()
});
static REWRITE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^rewrite \[([A-Za-z][A-Za-z0-9_]*)\]( backwards)?(?: with (.+?))?(?: in \[([A-Za-z][A-Za-z0-9_]*)\])?$").unwrap()
});
static CHAIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^chain \[([A-Za-z][A-Za-z0-9_]*)\] with \[([A-Za-z][A-Za-z0-9_]*)\]$").unwrap()
});

pub(crate) fn identifier(value: &str) -> bool {
    IDENTIFIER.is_match(value)
        && !value.starts_with("prooflab_")
        && !FORBIDDEN_TERM_WORD.is_match(value)
}

pub(crate) fn term(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.len() > 4_096
        || FORBIDDEN_TERM_WORD.is_match(raw)
        || raw.contains("--")
        || raw.contains("/-")
        || raw.contains("-/")
        || raw.contains(":=")
    {
        return Err(format!(
            "Expected a mathematical expression, found {raw:?}."
        ));
    }
    let mut brackets = Vec::new();
    for character in raw.chars() {
        match character {
            '(' | '[' | '{' | '⟨' => brackets.push(character),
            ')' | ']' | '}' | '⟩' => {
                let expected = match character {
                    ')' => '(',
                    ']' => '[',
                    '}' => '{',
                    _ => '⟨',
                };
                if brackets.pop() != Some(expected) {
                    return Err("The mathematical expression has mismatched brackets.".into());
                }
            }
            ch if ch.is_alphanumeric()
                || " \t_'.:+-*/%^=<>≤≥≠∧∨¬∃∀∈∉∣∅∪∩↔→⇒⟹↦⊆⊂×÷∘∑∏‖∖|,!?".contains(ch) =>
                {}
            _ => {
                return Err(format!(
                    "Unsupported character {character:?} in mathematical expression."
                ));
            }
        }
    }
    if !brackets.is_empty() {
        return Err("The mathematical expression has unclosed brackets.".into());
    }
    let normalized = raw
        .replace("->", "→")
        .replace("<=", "≤")
        .replace(">=", "≥")
        .replace("!=", "≠")
        .replace('½', "(1 / 2)");
    let normalized = if normalized.contains('↦') && LAMBDA.is_match(&normalized) {
        LAMBDA.replace_all(&normalized, "fun ").replace('↦', " => ")
    } else {
        normalized
    };
    let multiplied = IMPLICIT_PRODUCT.replace_all(&normalized, "${1} * ${2}");
    Ok(SPACED_PRODUCT
        .replace_all(&multiplied, "${1}${2} * ${3}")
        .into_owned())
}

#[derive(Clone, Debug, serde::Serialize)]
pub(crate) struct Reference {
    pub lean: String,
    pub ty: String,
    pub kind: &'static str,
}

pub(crate) fn uses_reference(source: &str, name: &str) -> bool {
    source
        .lines()
        .filter(|line| !line.trim_start().starts_with("--"))
        .any(|line| {
            REFERENCE
                .captures_iter(line)
                .any(|capture| &capture[1] == name)
                || line
                    .split(|ch: char| !ch.is_alphanumeric() && ch != '_')
                    .any(|word| word.strip_prefix("prooflab_") == Some(name))
        })
}

pub(crate) struct Line {
    pub lean: String,
    pub source: Option<usize>,
    pub phase: Option<&'static str>,
    pub display: bool,
}

pub(crate) struct Compiled {
    pub lines: Vec<Line>,
    pub diagnostics: Vec<Diagnostic>,
    pub subgoals: Vec<Subgoal>,
}

impl Compiled {
    fn push(&mut self, depth: usize, source: Option<usize>, lean: &str) {
        let padding = "  ".repeat(depth);
        self.lines.extend(lean.lines().map(|lean| Line {
            lean: format!("{padding}{lean}"),
            source,
            phase: None,
            display: true,
        }));
    }

    fn probe(
        &mut self,
        depth: usize,
        source: Option<usize>,
        tactic: &str,
        phase: Option<&'static str>,
    ) {
        if let Some(source) = source {
            self.lines.push(Line {
                lean: format!("{}{tactic}", "  ".repeat(depth)),
                source: Some(source),
                phase,
                display: false,
            });
        }
    }

    fn trace(&mut self, depth: usize, source: Option<usize>, phase: &'static str) {
        self.probe(depth, source, "trace_state", Some(phase));
    }
}

enum Branch {
    Natural(String),
    Disjunction(String),
    Constructor,
}

struct Frame {
    target: String,
    references: HashMap<String, Reference>,
    empty: bool,
    pending: Option<(String, Reference)>,
    branch: Option<Branch>,
    line: usize,
    subgoal: Option<usize>,
}

pub fn lint(source: &str) -> Vec<Diagnostic> {
    compile(
        source,
        HashMap::new(),
        "",
        &mut Model::new(false),
        false,
        false,
    )
    .diagnostics
}

pub(crate) fn compile(
    source: &str,
    references: HashMap<String, Reference>,
    target: &str,
    model: &mut Model,
    checking: bool,
    explain: bool,
) -> Compiled {
    let mut output = Compiled {
        lines: Vec::new(),
        diagnostics: Vec::new(),
        subgoals: Vec::new(),
    };
    let lint_only = target.is_empty();
    let mut frames = vec![Frame {
        target: target.to_string(),
        references,
        empty: true,
        pending: None,
        branch: None,
        line: 1,
        subgoal: None,
    }];
    for (index, raw) in source.lines().enumerate() {
        let line = index + 1;
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with("--") {
            continue;
        }
        let indent = raw.len() - raw.trim_start_matches(' ').len();
        let level = indent / 2;
        let at = checking.then_some(line);
        if indent % 2 != 0 || raw[indent..].starts_with('\t') || level >= frames.len() || level > 24
        {
            output.diagnostics.push(Diagnostic::new(
                line,
                "error",
                "ProofScript",
                "Indent a subgoal or case body by two spaces.",
            ));
            continue;
        }
        while frames.len() > level + 1 {
            finish_frame(&mut frames, &mut output, checking, explain, line - 1);
        }
        let frame = frames.last_mut().unwrap();
        if let Some((label, reference)) = frame.pending.take() {
            frame.references.insert(label, reference);
        }
        if trimmed.eq_ignore_ascii_case("case zero:")
            || SUCCESSOR_CASE.is_match(trimmed)
            || NAMED_CASE.is_match(trimmed)
        {
            match proof_case(trimmed, frame) {
                Ok((label, tactic, references)) => {
                    output.push(level + 1, at, &tactic);
                    output.trace(level + 2, at, "before");
                    let subgoal = output.subgoals.len();
                    output.subgoals.push(Subgoal {
                        label,
                        target: String::new(),
                        line,
                        depth: level + 1,
                        case: true,
                        end_line: line,
                        closed: None,
                    });
                    frames.push(Frame {
                        target: String::new(),
                        references,
                        empty: true,
                        pending: None,
                        branch: None,
                        line,
                        subgoal: Some(subgoal),
                    });
                }
                Err((severity, engine, message)) => output
                    .diagnostics
                    .push(Diagnostic::new(line, severity, engine, message)),
            }
            continue;
        }
        if let Some(captures) = SUBGOAL.captures(trimmed) {
            let label = captures[1].to_string();
            let parsed = term(captures[2].trim_end_matches('.'));
            match parsed {
                Ok(goal) if identifier(&label) && !frame.references.contains_key(&label) => {
                    output.trace(level + 1, at, "before");
                    output.push(level + 1, at, &format!("have {label} : ({goal}) := by"));
                    let references = frame.references.clone();
                    frame.empty = false;
                    frame.line = line;
                    frame.pending = Some((
                        label.clone(),
                        Reference {
                            lean: label.clone(),
                            ty: goal.clone(),
                            kind: "subgoal",
                        },
                    ));
                    let subgoal = output.subgoals.len();
                    output.subgoals.push(Subgoal {
                        label,
                        target: goal.clone(),
                        line,
                        depth: level + 1,
                        case: false,
                        end_line: line,
                        closed: None,
                    });
                    frames.push(Frame {
                        target: goal,
                        references,
                        empty: true,
                        pending: None,
                        branch: None,
                        line,
                        subgoal: Some(subgoal),
                    });
                }
                Ok(_) => output.diagnostics.push(Diagnostic::new(
                    line,
                    "error",
                    "ProofScript",
                    "Choose a unique subgoal identifier.",
                )),
                Err(message) => {
                    output
                        .diagnostics
                        .push(Diagnostic::new(line, "error", "ProofScript", message))
                }
            }
            continue;
        }
        match statement(trimmed, frame, model, lint_only, line) {
            Ok(tactic) => {
                output.trace(level + 1, at, "before");
                if explain {
                    if tactic == "rfl" || tactic.ends_with(" from by rfl)") {
                        output.probe(level + 1, at, "prooflab_internal_reduce", Some("reduction"));
                    }
                    if matches!(tactic.as_str(), "simp" | "simp_all") {
                        output.probe(
                            level + 1,
                            at,
                            "set_option trace.Meta.Tactic.simp.rewrite true in",
                            None,
                        );
                    }
                }
                output.push(level + 1, at, &tactic);
                if explain {
                    output.probe(level + 1, at, "prooflab_internal_after", Some("step"));
                }
                frame.empty = false;
                frame.line = line;
            }
            Err((severity, engine, message)) => {
                output
                    .diagnostics
                    .push(Diagnostic::new(line, severity, engine, message));
                if severity != "error" {
                    output.trace(level + 1, at, "before");
                    output.push(level + 1, at, "skip");
                    frame.empty = false;
                    frame.line = line;
                }
            }
        }
    }
    let end_line = source.split('\n').count();
    frames[0].line = end_line;
    while !frames.is_empty() {
        finish_frame(&mut frames, &mut output, checking, explain, end_line);
    }
    output
}

fn proof_case(
    raw: &str,
    frame: &Frame,
) -> Result<(String, String, HashMap<String, Reference>), StepIssue> {
    let Some(captures) = NAMED_CASE.captures(raw) else {
        return induction_case(raw, frame);
    };
    let side = captures[1].to_ascii_lowercase();
    let mut label = side.clone();
    label[..1].make_ascii_uppercase();
    let mut references = frame.references.clone();
    match (&frame.branch, captures.get(2)) {
        (Some(Branch::Disjunction(disjunction)), Some(binding))
            if matches!(side.as_str(), "left" | "right") =>
        {
            let binding = binding.as_str();
            references.remove(disjunction);
            if !identifier(binding) || references.contains_key(binding) {
                return Err(syntax("Choose a fresh name for the fact in this case."));
            }
            references.insert(
                binding.into(),
                Reference {
                    lean: binding.into(),
                    ty: String::new(),
                    kind: "hypothesis",
                },
            );
            let constructor = if side == "left" { "inl" } else { "inr" };
            Ok((
                label,
                format!("case {constructor} {binding} =>"),
                references,
            ))
        }
        (Some(Branch::Constructor), None) => {
            let constructor = match side.as_str() {
                "forward" => "mp",
                "backward" => "mpr",
                _ => side.as_str(),
            };
            Ok((label, format!("case {constructor} =>"), references))
        }
        _ => Err(syntax(
            "Use Cases on with a named fact in each branch, or Split with unnamed branches.",
        )),
    }
}

fn induction_case(
    raw: &str,
    frame: &Frame,
) -> Result<(String, String, HashMap<String, Reference>), StepIssue> {
    let Some(Branch::Natural(variable)) = &frame.branch else {
        return Err(syntax(
            "Start natural-number induction before opening this case.",
        ));
    };
    let mut references = frame.references.clone();
    references.remove(variable);
    let Some(captures) = SUCCESSOR_CASE.captures(raw) else {
        return Ok(("Zero".into(), "case zero =>".into(), references));
    };
    let (predecessor, hypothesis) = (&captures[1], &captures[2]);
    if predecessor == hypothesis
        || [predecessor, hypothesis]
            .iter()
            .any(|name| !identifier(name) || references.contains_key(*name))
    {
        return Err(syntax(
            "Choose two fresh names for the predecessor and induction hypothesis.",
        ));
    }
    references.insert(
        predecessor.into(),
        Reference {
            lean: predecessor.into(),
            ty: "Nat".into(),
            kind: "variable",
        },
    );
    references.insert(
        hypothesis.into(),
        Reference {
            lean: hypothesis.into(),
            ty: String::new(),
            kind: "induction hypothesis",
        },
    );
    Ok((
        "Successor".into(),
        format!("case succ {predecessor} {hypothesis} =>"),
        references,
    ))
}

fn finish_frame(
    frames: &mut Vec<Frame>,
    output: &mut Compiled,
    checking: bool,
    explain: bool,
    end_line: usize,
) {
    let depth = frames.len();
    let frame = frames.pop().unwrap();
    let source = checking.then_some(frame.line);
    if frame.empty {
        output.trace(depth, source, "before");
        output.push(depth, source, "skip");
    }
    if let Some(index) = frame.subgoal {
        let goal = &mut output.subgoals[index];
        goal.end_line = end_line;
        let header = goal.line;
        if checking && explain {
            output.probe(
                depth,
                Some(header),
                "prooflab_internal_after",
                Some("scope_end"),
            );
        }
    }
    if let Some(source) = source {
        output.lines.push(Line {
            lean: format!("{}try trace_state", "  ".repeat(depth)),
            source: Some(source),
            phase: Some(if depth == 1 { "final" } else { "subgoal" }),
            display: false,
        });
    }
}

type StepIssue = (&'static str, &'static str, String);

fn syntax(message: impl Into<String>) -> StepIssue {
    ("error", "ProofScript", message.into())
}

fn resolve(frame: &Frame, label: &str, lint_only: bool) -> Result<Reference, StepIssue> {
    frame
        .references
        .get(label)
        .cloned()
        .or_else(|| {
            lint_only.then(|| Reference {
                lean: label.to_string(),
                ty: String::new(),
                kind: "hypothesis",
            })
        })
        .ok_or_else(|| syntax(format!("Unknown reference [{label}] in this scope.")))
}

fn with_period(line: &str) -> Result<&str, StepIssue> {
    line.strip_suffix('.')
        .map(str::trim_end)
        .ok_or_else(|| syntax("End the proof step with a period."))
}

fn statement(
    raw: &str,
    frame: &mut Frame,
    model: &mut Model,
    lint_only: bool,
    line: usize,
) -> Result<String, StepIssue> {
    let text = with_period(raw)?;
    if let Some(capture) = DEFINE_LOCAL.captures(text) {
        let name = &capture[1];
        let value = term(&capture[3]).map_err(syntax)?;
        let ty = capture
            .get(2)
            .map(|ty| term(ty.as_str()))
            .transpose()
            .map_err(syntax)?;
        bind_local(
            frame,
            name,
            ty.clone().unwrap_or_default(),
            "local definition",
        )?;
        let annotation = ty.map(|ty| format!(" : ({ty})")).unwrap_or_default();
        return Ok(format!("let {name}{annotation} := ({value})"));
    }
    if let Some(capture) = EXTENSIONALITY.captures(text) {
        let name = &capture[1];
        bind_local(frame, name, String::new(), "introduced")?;
        return Ok(format!("apply Set.ext\nintro {name}"));
    }
    if let Some(capture) = FROM
        .captures(text)
        .or_else(|| REFERENCE_WITHOUT_COMMA.captures(text))
    {
        let references = REFERENCE
            .captures_iter(&capture[1])
            .map(|reference| resolve(frame, &reference[1], lint_only))
            .collect::<Result<Vec<_>, _>>()?;
        let clause = &capture[2];
        if let Some(claim) = after(clause, "we have ") {
            if references.len() != 1 {
                return Err(syntax("An asserted fact needs one reference."));
            }
            let claim = after(claim, "that ").unwrap_or(claim);
            let mut clauses = INLINE_CONCLUSION.splitn(claim, 2);
            let claim = term(clauses.next().unwrap()).map_err(syntax)?;
            let mut tactic = format!(
                "have prooflab_internal{line} : ({claim}) := by exact {}\nclear prooflab_internal{line}",
                references[0].lean
            );
            if let Some(claim) = clauses.next() {
                tactic.push('\n');
                tactic.push_str(&conclusion(claim, &algebra(frame, &references))?);
            }
            return Ok(tactic);
        }
        if clause.eq_ignore_ascii_case("algebraically")
            || clause.eq_ignore_ascii_case("arithmetically")
        {
            return Ok(format!("exact (by {})", algebra(frame, &references)));
        }
        if let Some(cue) = after(clause, "by ") {
            return technique(cue, &references, frame, model, lint_only, line);
        }
        if let Some(claim) = after(clause, "therefore, algebraically, ") {
            return conclusion(claim, &algebra(frame, &references));
        }
        return Err(syntax(
            "After a reference, use “we have …”, “algebraically”, or “by …”.",
        ));
    }
    if let Some(capture) = THEREFORE.captures(text) {
        let tactic = technique(&capture[1], &[], frame, model, lint_only, line)?;
        return conclusion(&capture[2], &tactic);
    }
    if let Some(capture) = INDUCT.captures(text) {
        let variable = &capture[1];
        let reference = resolve(frame, variable, lint_only)?;
        if !lint_only && !matches!(reference.kind, "variable" | "introduced") {
            return Err(syntax("Induct on a natural-number variable."));
        }
        frame.branch = Some(Branch::Natural(variable.into()));
        return Ok(format!("induction {}", reference.lean));
    }
    if let Some(capture) = CASES_ON.captures(text) {
        let reference = resolve(frame, &capture[1], lint_only)?;
        if matches!(reference.kind, "definition" | "theorem") {
            return Err(syntax("Choose a local disjunction for Cases on."));
        }
        frame.branch = Some(Branch::Disjunction(capture[1].into()));
        return Ok(format!("cases {}", reference.lean));
    }
    if let Some(capture) = REWRITE.captures(text) {
        let rule = resolve(frame, &capture[1], lint_only)?;
        let direction = if capture.get(2).is_some() { "← " } else { "" };
        let args = capture
            .get(3)
            .map(|arguments| term_arguments(arguments.as_str()))
            .transpose()?
            .unwrap_or_default();
        let mut tactic = format!("rw [{direction}{}{args}]", rule.lean);
        if let Some(location) = capture.get(4) {
            let reference = resolve(frame, location.as_str(), lint_only)?;
            if matches!(reference.kind, "definition" | "theorem") {
                return Err(syntax("The rewrite location must be a local fact."));
            }
            tactic.push_str(&format!(" at {}", reference.lean));
        }
        return Ok(tactic);
    }
    if let Some(capture) = CHAIN.captures(text) {
        let first = resolve(frame, &capture[1], lint_only)?;
        let second = resolve(frame, &capture[2], lint_only)?;
        return Ok(format!("exact Eq.trans {} {}", first.lean, second.lean));
    }
    if let Some(target) = after(text, "change goal to ") {
        return Ok(format!("change ({})", term(target).map_err(syntax)?));
    }
    if let Some(capture) = USE_LEAN.captures(text) {
        let name = &capture[1];
        if FORBIDDEN_TERM_WORD.is_match(name) {
            return Err(syntax("Choose a public Lean declaration."));
        }
        let args = capture
            .get(2)
            .map(|arguments| term_arguments(arguments.as_str()))
            .transpose()?
            .unwrap_or_default();
        return Ok(format!("exact ({name}{args})"));
    }
    if let Some(capture) = APPLY_USING.captures(text) {
        let rule = resolve(frame, &capture[1], lint_only)?;
        let args = capture
            .get(2)
            .map(|args| term_arguments(args.as_str()))
            .transpose()?
            .unwrap_or_default();
        let evidence = REFERENCE
            .captures_iter(&capture[3])
            .map(|fact| {
                resolve(frame, &fact[1], lint_only).map(|binding| format!("exact {}", binding.lean))
            })
            .collect::<Result<Vec<_>, _>>()?;
        return Ok(format!(
            "focus\n  apply ({}{args})\n  all_goals first | {} | skip",
            rule.lean,
            evidence.join(" | ")
        ));
    }
    if let Some(capture) = UNFOLD_IN.captures(text) {
        let rule = resolve(frame, &capture[1], lint_only)?;
        let location = resolve(frame, &capture[2], lint_only)?;
        if !lint_only
            && (!matches!(rule.kind, "definition" | "local definition")
                || matches!(location.kind, "definition" | "theorem"))
        {
            return Err(syntax("Choose a definition and a local hypothesis."));
        }
        let unfold = if rule.kind == "local definition" {
            format!("dsimp [{}]", rule.lean)
        } else {
            format!("unfold {}", rule.lean)
        };
        return Ok(format!("{unfold} at {}", location.lean));
    }
    if let Some(capture) = WITH_REFERENCE.captures(text) {
        let reference = resolve(frame, &capture[2], lint_only)?;
        let args = capture
            .get(3)
            .map(|arguments| term_arguments(arguments.as_str()))
            .transpose()?
            .unwrap_or_default();
        let application = if args.is_empty() {
            reference.lean.clone()
        } else {
            format!("({}{args})", reference.lean)
        };
        return match capture[1].to_ascii_lowercase().as_str() {
            "apply" => Ok(format!("apply {application}")),
            "unfold" if args.is_empty() && reference.kind == "local definition" => {
                Ok(format!("dsimp [{}]", reference.lean))
            }
            "unfold" if args.is_empty() => Ok(format!("unfold {}", reference.lean)),
            "unfold" => Err(syntax(
                "Unfold takes a definition name without explicit arguments.",
            )),
            _ => Ok(format!("exact {application}")),
        };
    }
    if let Some(capture) = INTRODUCE.captures(text) {
        let label = &capture[1];
        bind_local(frame, label, String::new(), "introduced")?;
        return Ok(format!("intro {label}"));
    }
    if let Some(capture) = TAKE_APART.captures(text) {
        let reference = resolve(frame, &capture[1], lint_only)?;
        let (left, right) = (&capture[2], &capture[3]);
        if left == right
            || [left, right]
                .iter()
                .any(|label| !identifier(label) || frame.references.contains_key(*label))
        {
            return Err(syntax("Choose two new names for the parts."));
        }
        frame.references.remove(&capture[1]);
        for label in [left, right] {
            frame.references.insert(
                label.into(),
                Reference {
                    lean: label.into(),
                    ty: String::new(),
                    kind: "introduced",
                },
            );
        }
        return Ok(format!("rcases {} with ⟨{left}, {right}⟩", reference.lean));
    }
    if text.eq_ignore_ascii_case("left") || text.eq_ignore_ascii_case("right") {
        return Ok(text.to_ascii_lowercase());
    }
    if let Some(witness) = after(text, "witness ") {
        return Ok(format!("refine ⟨{}, ?_⟩", term(witness).map_err(syntax)?));
    }
    if text.eq_ignore_ascii_case("split") {
        frame.branch = Some(Branch::Constructor);
        return Ok("constructor".into());
    }
    if let Some(cue) = after(text, "by ") {
        return technique(cue, &[], frame, model, lint_only, line);
    }
    Err(syntax(
        "Start with a ProofScript step such as Introduce, Define, To show, Apply, Extensionally, Split, or By.",
    ))
}

fn bind_local(
    frame: &mut Frame,
    name: &str,
    ty: String,
    kind: &'static str,
) -> Result<(), StepIssue> {
    if !identifier(name) || frame.references.contains_key(name) {
        return Err(syntax(format!(
            "Identifier {name} is reserved or already in scope."
        )));
    }
    frame.references.insert(
        name.into(),
        Reference {
            lean: name.into(),
            ty,
            kind,
        },
    );
    Ok(())
}

fn term_arguments(source: &str) -> Result<String, StepIssue> {
    let mut depth = 0isize;
    let mut start = 0;
    let mut args = String::new();
    for (end, character) in source
        .char_indices()
        .chain(std::iter::once((source.len(), ',')))
    {
        match character {
            '(' | '[' | '{' | '⟨' => depth += 1,
            ')' | ']' | '}' | '⟩' => depth -= 1,
            ',' if depth == 0 => {
                let arg = source[start..end].trim();
                if !arg.starts_with('(') || !arg.ends_with(')') {
                    return Err(syntax("Put each explicit argument in parentheses."));
                }
                args.push(' ');
                args.push_str(&term(arg).map_err(syntax)?);
                start = end + 1;
            }
            _ => {}
        }
    }
    if depth != 0 || start != source.len() + 1 {
        return Err(syntax("Separate parenthesized arguments with commas."));
    }
    Ok(args)
}

fn algebra(frame: &Frame, cited: &[Reference]) -> String {
    let mut uncited: Vec<_> = frame
        .references
        .values()
        .filter(|reference| {
            matches!(
                reference.kind,
                "hypothesis" | "subgoal" | "introduced" | "induction hypothesis"
            ) && !cited.iter().any(|citation| citation.lean == reference.lean)
        })
        .map(|reference| reference.lean.as_str())
        .collect();
    uncited.sort_unstable();
    let mut tactics: Vec<_> = uncited
        .iter()
        .map(|name| format!("try clear {name}"))
        .collect();
    let globals: Vec<_> = cited
        .iter()
        .filter(|reference| matches!(reference.kind, "theorem" | "definition"))
        .map(|reference| reference.lean.as_str())
        .collect();
    if globals.is_empty() {
        tactics.push("grind".into());
    } else {
        tactics.push(format!("grind [{}]", globals.join(", ")));
    }
    if tactics.len() == 1 {
        tactics.remove(0)
    } else {
        format!("\n  {}", tactics.join("\n  "))
    }
}

fn conclusion(claim: &str, tactic: &str) -> Result<String, StepIssue> {
    let claim = term(claim).map_err(syntax)?;
    Ok(format!("exact (show ({claim}) from by {tactic})"))
}

fn technique(
    cue: &str,
    references: &[Reference],
    frame: &Frame,
    model: &mut Model,
    lint_only: bool,
    line: usize,
) -> Result<String, StepIssue> {
    let cue = cue.trim();
    match cue.to_ascii_lowercase().as_str() {
        "algebraically" | "arithmetically" | "arithmetic" | "algebra" => return Ok("grind".into()),
        "integer arithmetic" => return Ok("omega".into()),
        "linear arithmetic" => return Ok("linarith".into()),
        "nonlinear arithmetic" => return Ok("nlinarith".into()),
        "polynomial identity" => return Ok("ring".into()),
        "numeric normalization" => return Ok("norm_num".into()),
        "positivity" => return Ok("positivity".into()),
        "contradiction" => return Ok("contradiction".into()),
        "reflexivity" | "reflexively" => return Ok("rfl".into()),
        "symmetry" => return Ok("symm".into()),
        "square nonnegativity" => return Ok("exact Int.sq_nonneg _".into()),
        "assumption" => return Ok("assumption".into()),
        "simplification" => return Ok("simp_all".into()),
        "decide" => return Ok("decide".into()),
        "truth" => return Ok("exact True.intro".into()),
        "excluded middle" => return Ok("apply Classical.em".into()),
        "" => return Err(syntax("Describe how to justify the proof step after “By”.")),
        _ => {}
    }
    if lint_only {
        return Ok("skip".into());
    }
    let mut scope: Vec<_> = frame.references.values().cloned().collect();
    scope.sort_by(|a, b| a.lean.cmp(&b.lean));
    model.translate(cue, &frame.target, &scope, references, line)
}

fn after<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    text.get(..prefix.len())
        .filter(|start| start.eq_ignore_ascii_case(prefix))
        .map(|_| &text[prefix.len()..])
}

#[cfg(test)]
mod tests {
    use super::{Model, Reference, compile, term};
    use std::collections::HashMap;

    #[test]
    fn preserves_natural_number_arguments_and_spaced_coefficients() {
        assert_eq!(
            term("prooflab_plus 0 n = n").unwrap(),
            "prooflab_plus 0 n = n"
        );
        assert_eq!(term("2 x + 3 = 4").unwrap(), "2 * x + 3 = 4");
        assert_eq!(term("13 % 4 = 1").unwrap(), "13 % 4 = 1");
    }

    #[test]
    fn specializes_a_cited_fact_with_parenthesized_terms() {
        let references = HashMap::from([(
            "H".into(),
            Reference {
                lean: "H".into(),
                ty: "∀ n : Nat, n = n".into(),
                kind: "hypothesis",
            },
        )]);
        let mut model = Model::new(false);
        let output = compile(
            "Use [H] with (a + (b + c)).",
            references,
            "a + (b + c) = a + (b + c)",
            &mut model,
            false,
            false,
        );
        assert!(output.diagnostics.is_empty());
        assert_eq!(output.lines[0].lean.trim(), "exact (H (a + (b + c)))");
    }

    #[test]
    fn disjunction_cases_keep_the_assumption_local_to_its_branch() {
        let references = HashMap::from([(
            "H".into(),
            Reference {
                lean: "H".into(),
                ty: "P ∨ Q".into(),
                kind: "hypothesis",
            },
        )]);
        let mut model = Model::new(false);
        let output = compile(
            "Cases on [H].\nCase left as [hp]:\n  Use [hp].\nCase right as [hq]:\n  Use [hp].",
            references,
            "R",
            &mut model,
            false,
            false,
        );
        assert_eq!(output.diagnostics.len(), 1);
        assert!(
            output.diagnostics[0]
                .message
                .contains("Unknown reference [hp]")
        );
    }
}
