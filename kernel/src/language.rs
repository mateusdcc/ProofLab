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
static SPACED_PRODUCT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b([0-9]+)[ \t]+(\p{L})\b").unwrap());
static REFERENCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[([A-Za-z][A-Za-z0-9_]*)\]").unwrap());
static THEREFORE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^therefore,\s*(\p{L}+),\s*(.+)$").unwrap());
static WITH_REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(use|exact|apply|rewrite|unfold) \[([A-Za-z][A-Za-z0-9_]*)\]$").unwrap()
});
static TAKE_APART: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^take \[([A-Za-z][A-Za-z0-9_]*)\] apart as ([A-Za-z][A-Za-z0-9_]*),\s*([A-Za-z][A-Za-z0-9_]*)$").unwrap()
});

static INTRODUCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^introduce ([A-Za-z][A-Za-z0-9_]*)$").unwrap());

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
                || " \t_'.:+-*/^=<>≤≥≠∧∨¬∃∀∈∉∣∅∪∩↔→⇒⟹↦⊆⊂×÷∘|,!?".contains(ch) =>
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
    let multiplied = IMPLICIT_PRODUCT.replace_all(&normalized, "${1} * ${2}");
    Ok(SPACED_PRODUCT
        .replace_all(&multiplied, "${1} * ${2}")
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

    fn trace(&mut self, depth: usize, source: Option<usize>, phase: &'static str) {
        if let Some(source) = source {
            self.lines.push(Line {
                lean: format!("{}trace_state", "  ".repeat(depth)),
                source: Some(source),
                phase: Some(phase),
                display: false,
            });
        }
    }
}

struct Frame {
    target: String,
    references: HashMap<String, Reference>,
    empty: bool,
    pending: Option<(String, Reference)>,
    line: usize,
}

pub fn lint(source: &str) -> Vec<Diagnostic> {
    compile(source, HashMap::new(), "", &mut Model::new(false), false).diagnostics
}

pub(crate) fn compile(
    source: &str,
    references: HashMap<String, Reference>,
    target: &str,
    model: &mut Model,
    checking: bool,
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
        line: 1,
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
                "Indent a subgoal body by two spaces.",
            ));
            continue;
        }
        while frames.len() > level + 1 {
            finish_frame(&mut frames, &mut output, checking);
        }
        let frame = frames.last_mut().unwrap();
        if let Some((label, reference)) = frame.pending.take() {
            frame.references.insert(label, reference);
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
                    output.subgoals.push(Subgoal {
                        label,
                        target: goal.clone(),
                        line,
                        depth: level + 1,
                    });
                    frames.push(Frame {
                        target: goal,
                        references,
                        empty: true,
                        pending: None,
                        line,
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
                output.push(level + 1, at, &tactic);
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
    frames[0].line = source.split('\n').count();
    while !frames.is_empty() {
        finish_frame(&mut frames, &mut output, checking);
    }
    output
}

fn finish_frame(frames: &mut Vec<Frame>, output: &mut Compiled, checking: bool) {
    let depth = frames.len();
    let frame = frames.pop().unwrap();
    let source = checking.then_some(frame.line);
    if frame.empty {
        output.trace(depth, source, "before");
        output.push(depth, source, "skip");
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
    if let Some(capture) = WITH_REFERENCE.captures(text) {
        let reference = resolve(frame, &capture[2], lint_only)?;
        return Ok(match capture[1].to_ascii_lowercase().as_str() {
            "apply" => format!("apply {}", reference.lean),
            "rewrite" => format!("rw [{}]", reference.lean),
            "unfold" => format!("unfold {}", reference.lean),
            _ => format!("exact {}", reference.lean),
        });
    }
    if let Some(capture) = INTRODUCE.captures(text) {
        let label = &capture[1];
        if !identifier(label) || frame.references.contains_key(label) {
            return Err(syntax(format!(
                "Identifier {label} is reserved or already in scope."
            )));
        }
        frame.references.insert(
            label.into(),
            Reference {
                lean: label.into(),
                ty: String::new(),
                kind: "introduced",
            },
        );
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
        return Ok("constructor".into());
    }
    if let Some(cue) = after(text, "by ") {
        return technique(cue, &[], frame, model, lint_only, line);
    }
    Err(syntax(
        "Start with From, To show, Therefore, Use, Apply, Rewrite, Unfold, Introduce, Take, Witness, Split, Left, Right, or By.",
    ))
}

fn algebra(frame: &Frame, cited: &[Reference]) -> String {
    let mut uncited: Vec<_> = frame
        .references
        .values()
        .filter(|reference| {
            matches!(reference.kind, "hypothesis" | "subgoal" | "introduced")
                && !cited.iter().any(|citation| citation.lean == reference.lean)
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
        "reflexivity" | "reflexively" => return Ok("rfl".into()),
        "square nonnegativity" => return Ok("exact Int.sq_nonneg _".into()),
        "assumption" => return Ok("assumption".into()),
        "simplification" => return Ok("simp_all".into()),
        "decide" => return Ok("decide".into()),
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
