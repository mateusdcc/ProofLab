use crate::{
    Binder, CheckRequest, Deck, Declaration,
    contextual::{case_completion, contextual_steps, evidence_completion},
    declarations::declarations,
    warm,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::LazyLock};

static APPLICATION_ARGS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^\s*(?:rewrite|apply|use|exact)\s+\[([A-Za-z]\w*)\](?:\s+backwards)?\s+with\s+",
    )
    .unwrap()
});
static LEAN_ARGS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*use lean\s+([A-Za-z_][A-Za-z0-9_.']*)\s+with\s+").unwrap()
});
static LEAN_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^\s*use lean\s+([A-Za-z0-9_.']*)[ \t]*$").unwrap());
static TERM_START: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*(?:witness\s+|change goal to\s+|to show \[[A-Za-z]\w*\]:\s*|define \[[A-Za-z]\w*\]\s*(?::[^=]+)?\s*:=\s*)").unwrap()
});
static BINDER_GROUP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\(\s*([A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*)\s*:").unwrap());
static ATOM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[\p{L}_][\p{L}\p{N}_'’]*(?:\.[\p{L}_][\p{L}\p{N}_'’]*)*|\d+|[^\s]").unwrap()
});
static EDITABLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[\p{L}_][\p{L}\p{N}_'’.]*$").unwrap());

#[derive(Deserialize)]
pub struct ArgumentRequest {
    pub deck: String,
    pub active: String,
    pub before: String,
    #[serde(default)]
    pub context: Option<Vec<Binder>>,
    #[serde(default)]
    pub targets: Vec<String>,
    #[serde(default)]
    pub proof: String,
    #[serde(default)]
    pub proofs: HashMap<String, String>,
    #[serde(default)]
    pub case_names: Option<Vec<String>>,
    #[serde(default)]
    pub goal_shape: Option<String>,
    #[serde(default)]
    pub lookup: bool,
}

#[derive(Serialize)]
pub struct ArgumentCompletion {
    pub from: usize,
    pub items: Vec<ArgumentItem>,
}

#[derive(Serialize)]
pub struct ArgumentItem {
    pub label: String,
    pub insert: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub declaration: Option<Declaration>,
}

#[derive(Deserialize)]
pub(crate) struct LeanApplication {
    name: String,
    args: Vec<String>,
}

fn rule_item(declaration: Declaration) -> ArgumentItem {
    ArgumentItem {
        label: declaration.name().into(),
        insert: declaration.name().into(),
        detail: declaration.signature().into(),
        declaration: Some(declaration),
    }
}

fn applicable_name(query: &str, name: &str) -> bool {
    name == query
        || [".mp", ".mpr"].into_iter().any(|suffix| {
            name.strip_suffix(suffix)
                .is_some_and(|base| query.starts_with(base) && name.starts_with(query))
        })
}

fn matching_applications(
    request: &ArgumentRequest,
    query: &str,
    rules: &[Declaration],
    typed_args: Option<&str>,
) -> Vec<ArgumentItem> {
    let names: Vec<_> = rules
        .iter()
        .map(Declaration::name)
        .filter(|name| applicable_name(query, name))
        .take(3)
        .collect();
    if names.is_empty() || request.lookup {
        return Vec::new();
    }
    let indent = request.before.len() - request.before.trim_start_matches(' ').len();
    let mut proof = request.proof.trim_end_matches('\n').to_owned();
    if !proof.is_empty() {
        proof.push('\n');
    }
    proof.push_str(&format!("{:indent$}By assumption.", ""));
    let line = proof.lines().count();
    let check = CheckRequest {
        deck: request.deck.clone(),
        active: request.active.clone(),
        proof,
        proofs: request.proofs.clone(),
        use_model: false,
        trace_steps: false,
        live_goals: false,
    };
    let Ok((mut program, compiled, false)) =
        crate::compile_check(&check, &mut crate::model::Model::new(false), true)
    else {
        return Vec::new();
    };
    if compiled
        .diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == "error")
    {
        return Vec::new();
    }
    program
        .suggest_applications(line, &names.join(","))
        .into_iter()
        .filter_map(|application| {
            let rule = rules.iter().find(|rule| rule.name() == application.name)?;
            let args = application
                .args
                .iter()
                .map(|arg| {
                    // Keep inserts on one ProofScript line and use the same normalization as the compiler.
                    crate::language::term(&format!("({arg})")).ok()
                })
                .collect::<Option<Vec<_>>>()?
                .join(", ");
            if typed_args
                .is_some_and(|typed| !args.starts_with(typed.trim_start()) && rule.name() == query)
            {
                return None;
            }
            let insert = if args.is_empty() {
                format!("{}.", rule.name())
            } else {
                format!("{} with {args}.", rule.name())
            };
            Some(ArgumentItem {
                label: insert.clone(),
                insert,
                detail: "Closes the current goal".into(),
                declaration: Some(rule.clone()),
            })
        })
        .collect()
}

pub fn argument_completion(request: &ArgumentRequest) -> Option<ArgumentCompletion> {
    if request.before.len() > 4096 || request.deck.len() > 1_048_576 {
        return None;
    }

    let deck: Deck = toml::from_str(&request.deck).ok()?;
    let position = deck
        .entries
        .iter()
        .position(|entry| entry.id == request.active)?;
    let entry = &deck.entries[position];
    let earlier = &deck.entries[..position];
    if let Some(name) = LEAN_NAME.captures(&request.before).and_then(|m| m.get(1)) {
        let mut rules = declarations(&deck, name.as_str(), request.lookup);
        rules.sort_by(|a, b| {
            (a.name() != name.as_str(), a.name()).cmp(&(b.name() != name.as_str(), b.name()))
        });
        let mut items = matching_applications(request, name.as_str(), &rules, None);
        items.extend(rules.into_iter().map(rule_item));
        return Some(completions(&request.before, name.start(), items));
    }
    let lean_arguments = LEAN_ARGS.captures(&request.before);
    let lean_rule = lean_arguments
        .as_ref()
        .and_then(|args| declarations(&deck, &args[1], true).into_iter().next());
    if let (Some(args), Some(rule)) = (&lean_arguments, &lean_rule) {
        let name = args.get(1)?;
        let no_explicit_args = rule.explicit(0).is_none();
        let rules = if no_explicit_args {
            declarations(&deck, name.as_str(), false)
        } else {
            vec![rule.clone()]
        };
        let typed = (!no_explicit_args).then_some(&request.before[args.get(0)?.end()..]);
        let mut items = matching_applications(request, name.as_str(), &rules, typed);
        if no_explicit_args {
            items.extend(
                rules
                    .into_iter()
                    .filter(|candidate| {
                        candidate.name() != name.as_str()
                            && applicable_name(name.as_str(), candidate.name())
                    })
                    .map(rule_item),
            );
        }
        if no_explicit_args || !items.is_empty() {
            return Some(completions(&request.before, name.start(), items));
        }
    }

    let terminal = if request.context.is_none() && !request.proof.trim().is_empty() {
        terminal_state(request)
    } else {
        None
    };
    let derived = terminal.as_deref().map(read_goals);
    let locals = request
        .context
        .clone()
        .or_else(|| derived.as_ref().map(|(locals, _, _)| locals.clone()))
        .unwrap_or_else(|| {
            entry
                .variables
                .iter()
                .chain(&entry.hypotheses)
                .cloned()
                .collect()
        });
    let target = request
        .targets
        .first()
        .map(String::as_str)
        .or_else(|| derived.as_ref()?.1)
        .or(entry.goal.as_deref())
        .unwrap_or("");
    let cases = request
        .case_names
        .as_deref()
        .or_else(|| derived.as_ref().map(|(_, _, cases)| cases.as_slice()))
        .unwrap_or(&[]);

    if let Some(result) = case_completion(request, cases, &locals)
        .or_else(|| evidence_completion(&request.before, &locals))
    {
        return Some(result);
    }
    let reference_arguments = APPLICATION_ARGS.captures(&request.before);
    let (start, expected_slot) =
        if let Some(arguments) = lean_arguments.as_ref().or(reference_arguments.as_ref()) {
            let start = arguments.get(0)?.end();
            let Some((index, open)) = argument_slot(&request.before[start..]) else {
                return Some(completions(
                    &request.before,
                    request.before.len(),
                    Vec::new(),
                ));
            };
            (start, Some((arguments.get(1)?.as_str(), index, open)))
        } else if let Some(term) = TERM_START.find(&request.before) {
            (term.end(), None)
        } else {
            return contextual_steps(request, target, &locals, earlier, deck.runtime);
        };
    let term = &request.before[start..];
    let from = EDITABLE
        .find(term)
        .map_or(request.before.len(), |m| start + m.start());
    let typed = &request.before[from..];
    let expected = expected_slot.and_then(|(rule, slot, _)| {
        if let Some(rule) = lean_rule.as_ref() {
            let parameter = rule.explicit(slot)?;
            return Some((parameter.name.as_str(), parameter.r#type.as_str()));
        }
        let lemma = earlier.iter().find(|item| item.id == rule)?;
        let parameter = lemma.variables.iter().chain(&lemma.hypotheses).nth(slot)?;
        Some((parameter.id.as_str(), parameter.ty.as_str()))
    });

    let concrete_lean_type = if lean_rule.is_some() {
        expected.map(|(_, ty)| ty).filter(|ty| {
            matches!(
                *ty,
                "Prop" | "Nat" | "ℕ" | "Int" | "ℤ" | "Rat" | "ℚ" | "Real" | "ℝ"
            )
        })
    } else {
        None
    };
    let mut applications = HashMap::new();
    let mut items = Vec::new();
    let mut push = |label: &str, detail: &str, contextual: bool| {
        let normalized = typed.replace("prooflab.", "prooflab_");
        let matches = label.starts_with(&normalized)
            || (!typed.is_empty()
                && label
                    .strip_prefix("prooflab_")
                    .is_some_and(|name| name.starts_with(typed)));
        if matches && !items.iter().any(|item: &ArgumentItem| item.label == label) {
            let detail = if let Some((name, ty)) = expected {
                format!("{name} : {ty} · {detail}")
            } else {
                detail.to_string()
            };
            let insert = if expected_slot.is_some_and(|(_, _, open)| !open) && contextual {
                format!("({label})")
            } else if expected_slot.is_some_and(|(_, _, open)| !open) {
                format!("({label} ")
            } else {
                label.to_string()
            };
            items.push(ArgumentItem {
                label: label.to_string(),
                insert,
                detail,
                declaration: None,
            });
        }
    };

    for definition in earlier
        .iter()
        .filter(|item| item.kind == "definition" && crate::language::identifier(&item.id))
    {
        let signature = definition.signature.as_deref().unwrap_or_default();
        let arity = BINDER_GROUP
            .captures_iter(signature)
            .map(|group| group[1].split_whitespace().count())
            .sum::<usize>();
        let name = format!("prooflab_{}", definition.id);
        applications.insert(name, (arity, signature));
        if let Some(symbol) = &definition.symbol {
            applications.insert(symbol.clone(), (arity, signature));
        }
    }
    let mut targets: Vec<&str> = request.targets.iter().map(String::as_str).collect();
    if targets.is_empty() {
        targets.extend(entry.goal.as_deref());
    }
    targets.extend(locals.iter().map(|binder| binder.ty.as_str()));
    for expression in targets {
        let tokens = ATOM.find_iter(expression).take(512).collect::<Vec<_>>();
        for (index, token) in tokens.iter().enumerate() {
            let Some(&(arity, _)) = applications.get(token.as_str()) else {
                continue;
            };
            if arity == 0 || arity > 12 {
                continue;
            }
            if let Some(end) = application_end(&tokens, index + 1, arity) {
                let label = expression[token.start()..end]
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                if crate::language::term(&label).is_ok() {
                    push(&label, "In the goal or local context", true);
                }
            }
        }
    }
    for local in locals
        .iter()
        .filter(|local| expected.is_some_and(|(_, ty)| ty == local.ty))
    {
        push(&local.id, &local.ty, true);
    }
    for local in &locals {
        if concrete_lean_type.is_none() {
            push(&local.id, &local.ty, true);
        }
    }
    let mut definitions: Vec<_> = applications.into_iter().collect();
    definitions.sort_by(|(a, _), (b, _)| a.cmp(b));
    for (name, (arity, signature)) in definitions {
        push(&name, signature, arity == 0);
    }
    if concrete_lean_type.is_none() {
        for (name, signature) in [("Nat.succ", "Nat → Nat"), ("Nat.pred", "Nat → Nat")] {
            push(name, signature, false);
        }
    }
    items.truncate(32);
    Some(ArgumentCompletion {
        from: request.before[..from].encode_utf16().count(),
        items,
    })
}

pub(crate) fn item(label: &str, detail: &str) -> ArgumentItem {
    ArgumentItem {
        label: label.into(),
        insert: label.into(),
        detail: detail.into(),
        declaration: None,
    }
}

pub(crate) fn completions(
    before: &str,
    from: usize,
    items: Vec<ArgumentItem>,
) -> ArgumentCompletion {
    ArgumentCompletion {
        from: before[..from].encode_utf16().count(),
        items,
    }
}

fn terminal_state(request: &ArgumentRequest) -> Option<String> {
    let result = crate::check_with(
        &CheckRequest {
            deck: request.deck.clone(),
            active: request.active.clone(),
            proof: request.proof.clone(),
            proofs: request.proofs.clone(),
            use_model: false,
            trace_steps: true,
            live_goals: false,
        },
        Some(warm::Lane::Full),
    );
    let depth = (request.before.len() - request.before.trim_start().len()) / 2 + 1;
    result
        .states
        .into_iter()
        .rev()
        .find(|state| {
            state.depth == depth && state.phase == if depth == 1 { "final" } else { "subgoal" }
        })
        .map(|state| state.text)
}

fn read_goals(text: &str) -> (Vec<Binder>, Option<&str>, Vec<String>) {
    let names = text
        .lines()
        .filter_map(|line| line.strip_prefix("case "))
        .map(str::to_owned)
        .collect();
    let first = text.split("\n\n").next().unwrap_or(text);
    let (bindings, target) = first.split_once("⊢ ").unwrap_or((first, ""));
    let locals = bindings
        .lines()
        .filter_map(|line| line.split_once(" : "))
        .flat_map(|(names, ty)| {
            names
                .split_whitespace()
                .filter(|name| crate::language::identifier(name))
                .map(|name| Binder {
                    id: name.into(),
                    ty: ty.into(),
                })
        })
        .collect();
    (locals, (!target.is_empty()).then_some(target), names)
}

// Explicit rewrite arguments are comma-separated at depth zero.
fn argument_slot(text: &str) -> Option<(usize, bool)> {
    let mut depth = 0isize;
    let mut index = 0;
    let mut closed = false;
    for character in text.chars() {
        match character {
            '(' | '[' | '{' | '⟨' => depth += 1,
            ')' | ']' | '}' | '⟩' => {
                depth -= 1;
                if depth < 0 {
                    return None;
                }
                closed = depth == 0;
            }
            ',' if depth == 0 => {
                index += 1;
                closed = false;
            }
            _ if closed && !character.is_whitespace() => return None,
            _ => {}
        }
    }
    (!closed).then_some((index, depth > 0))
}

fn application_end(tokens: &[regex::Match<'_>], mut next: usize, arity: usize) -> Option<usize> {
    for _ in 0..arity {
        let token = tokens.get(next)?.as_str();
        if token == "(" {
            let mut depth = 1;
            next += 1;
            while depth > 0 {
                match tokens.get(next)?.as_str() {
                    "(" => depth += 1,
                    ")" => depth -= 1,
                    _ => {}
                }
                next += 1;
            }
        } else if token.starts_with(|c: char| c.is_alphanumeric() || c == '_') {
            next += 1;
        } else {
            return None;
        }
    }
    Some(tokens.get(next - 1)?.end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lean_completion_uses_local_hypotheses_and_combines_conjunctions() {
        let deck = r#"
[[entries]]
id = "exercise"
kind = "theorem"
goal = "B → C → A"
variables = [{ id = "A", type = "Prop" }, { id = "B", type = "Prop" }, { id = "C", type = "Prop" }]
hypotheses = [{ id = "equiv", type = "A ↔ B ∧ C" }]
"#;
        let parsed: Deck = toml::from_str(deck).unwrap();
        if declarations(&parsed, "Iff.mpr", true).is_empty() {
            return; // Lean is an optional external dependency of the Rust tests.
        }
        let prefix = "Introduce hB.\nIntroduce hC.";
        let request = |proof: &str| ArgumentRequest {
            deck: deck.into(),
            active: "exercise".into(),
            before: "Use Lean Iff.mpr".into(),
            proof: proof.into(),
            proofs: HashMap::new(),
            context: None,
            targets: Vec::new(),
            case_names: None,
            goal_shape: None,
            lookup: false,
        };
        let suggestions = argument_completion(&request(prefix)).unwrap();
        let suggestion = &suggestions.items[0];
        assert_eq!(suggestion.insert, "Iff.mpr with (equiv), (⟨hB, hC⟩).");
        let completed = crate::check_warm(&CheckRequest {
            deck: deck.into(),
            active: "exercise".into(),
            proof: format!("{prefix}\nUse Lean {}", suggestion.insert),
            proofs: HashMap::new(),
            use_model: false,
            trace_steps: false,
            live_goals: false,
        });
        assert_eq!(completed.status, "verified", "{:?}", completed.diagnostics);
        let missing = argument_completion(&request("Introduce hB.")).unwrap();
        assert!(
            missing
                .items
                .iter()
                .all(|candidate| !candidate.insert.ends_with('.'))
        );
    }
}
