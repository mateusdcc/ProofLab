use crate::{CheckRequest, CheckResult, ProofState, check, language};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
pub struct InlineRequest {
    #[serde(flatten)]
    pub context: CheckRequest,
    /// Spaces already typed on the next line. The proof contains earlier lines only.
    pub indent: usize,
    #[serde(default)]
    pub following: String,
}

/// Propose one ProofScript step and keep it only if Lean accepts it and the goals change.
pub fn inline_completion(mut request: InlineRequest) -> Option<String> {
    if request.indent % 2 != 0
        || request.indent > 48
        || request.context.proof.len() + request.following.len() > 65_536
    {
        return None;
    }
    request.context.use_model = false;
    request.context.trace_steps = false;
    let before = check(&request.context);
    if before.status != "open" || has_pending_model(&before) {
        return None;
    }
    let depth = request.indent / 2 + 1;
    let state = terminal_state(&before, depth)?;
    if deepest_open_subgoal(&before) > depth {
        return None;
    }
    let candidates = candidates(state);
    if !request.context.proof.is_empty() && !request.context.proof.ends_with('\n') {
        request.context.proof.push('\n');
    }
    request.context.proof.push_str(&" ".repeat(request.indent));
    let prefix = request.context.proof.len();
    let has_following_steps = request.following.lines().any(|line| {
        let line = line.trim();
        !line.is_empty() && !line.starts_with("--")
    });
    for candidate in candidates {
        request.context.proof.truncate(prefix);
        request.context.proof.push_str(&candidate);
        let after = check(&request.context);
        if after.status == "verified"
            || (after.status == "open"
                && !has_pending_model(&after)
                && terminal_state(&after, depth).is_none_or(|next| next.text != state.text))
        {
            if has_following_steps {
                request.context.proof.push('\n');
                request.context.proof.push_str(&request.following);
                let full = check(&request.context);
                if !matches!(full.status, "open" | "verified") || has_pending_model(&full) {
                    continue;
                }
            }
            return Some(candidate);
        }
    }
    None
}

fn has_pending_model(result: &CheckResult) -> bool {
    result
        .diagnostics
        .iter()
        .any(|item| item.source == "Local model")
}

fn terminal_state(result: &CheckResult, depth: usize) -> Option<&ProofState> {
    result.states.iter().rev().find(|state| {
        state.depth == depth && state.phase == if depth == 1 { "final" } else { "subgoal" }
    })
}

fn deepest_open_subgoal(result: &CheckResult) -> usize {
    result
        .states
        .iter()
        .filter(|state| state.phase == "subgoal")
        .map(|state| state.depth)
        .max()
        .unwrap_or(1)
}

fn candidates(state: &ProofState) -> Vec<String> {
    let mut context = Vec::new();
    let mut goal = None;
    for line in state.text.lines() {
        if let Some(target) = line.strip_prefix("⊢ ") {
            goal = Some(target);
            break;
        }
        if let Some((names, ty)) = line.split_once(" : ") {
            context.extend(
                names
                    .split_whitespace()
                    .filter(|name| language::identifier(name))
                    .map(|name| (name, ty)),
            );
        }
    }
    let Some(goal) = goal else { return Vec::new() };
    let names: HashSet<_> = context.iter().map(|(name, _)| *name).collect();
    let mut suggestions = Vec::new();
    if let Some((name, _)) = context
        .iter()
        .find(|(_, ty)| normalized(ty) == normalized(goal))
    {
        suggestions.push(format!("Use [{name}]."));
    }
    if let Some((name, _)) = context.iter().find(|(_, ty)| {
        sides(ty, '→').is_some_and(|(_, consequent)| normalized(consequent) == normalized(goal))
    }) {
        suggestions.push(format!("Apply [{name}]."));
    }
    if let Some(definition) = goal
        .split_whitespace()
        .next()
        .and_then(|head| head.strip_prefix("prooflab_"))
        .filter(|name| language::identifier(name))
    {
        suggestions.push(format!("Unfold [{definition}]."));
    }
    let nonnegative =
        sides(goal, '≤').or_else(|| sides(goal, '≥').map(|(upper, lower)| (lower, upper)));
    if let Some((lower, upper)) = nonnegative
        && lower.trim() == "0"
        && upper.trim_end().ends_with("^ 2")
    {
        suggestions.push("By square nonnegativity.".into());
    }
    if goal.starts_with('∃') {
        if let Some(witness) = witness(goal) {
            suggestions.push(format!("Witness ({witness})."));
        }
    } else if goal.starts_with('∀') || sides(goal, '→').is_some() || goal.starts_with('¬') {
        suggestions.push(format!("Introduce {}.", fresh("h", &names)));
    } else if sides(goal, '∧').is_some() || sides(goal, '↔').is_some() {
        suggestions.push("Split.".into());
    } else if let Some((left, right)) = sides(goal, '∨') {
        let matches = |term: &str| {
            term.trim() == "True"
                || context
                    .iter()
                    .any(|(_, ty)| normalized(ty) == normalized(term))
        };
        if matches(right) {
            suggestions.push("Right.".into());
        }
        if matches(left) {
            suggestions.push("Left.".into());
        }
    } else if let Some((left, right)) = sides(goal, '=') {
        if normalized(left) == normalized(right) {
            suggestions.push("By reflexivity.".into());
        }
        if let Some((name, _)) = context
            .iter()
            .rev()
            .find(|(_, ty)| sides(ty, '=').is_some())
        {
            suggestions.push(format!("From [{name}], algebraically."));
        }
    }

    if let Some((name, _)) = context
        .iter()
        .find(|(_, ty)| sides(ty, '∧').is_some() || ty.starts_with('∃'))
    {
        let left = fresh("hLeft", &names);
        let right = fresh("hRight", &names);
        suggestions.push(format!("Take [{name}] apart as {left}, {right}."));
    }
    if context
        .iter()
        .any(|(_, ty)| matches!(*ty, "Int" | "Nat" | "Rat" | "ℤ" | "ℕ" | "ℚ"))
        || context.iter().any(|(_, ty)| sides(ty, '=').is_some())
    {
        suggestions.push("By arithmetic.".into());
    }
    suggestions.push("By simplification.".into());
    suggestions
}

fn witness(goal: &str) -> Option<&str> {
    let (binder, property) = sides(goal.strip_prefix('∃')?, ',')?;
    let variable = binder.split_whitespace().next()?;
    let (left, right) = sides(property, '∧').unwrap_or((property, ""));
    [left, right].into_iter().find_map(|term| {
        let (lhs, rhs) = sides(term, '=')?;
        let expression = if lhs.trim() == variable {
            rhs.trim()
        } else if rhs.trim() == variable {
            lhs.trim()
        } else {
            return None;
        };
        (!expression
            .split(|ch: char| !ch.is_alphanumeric() && ch != '_')
            .any(|word| word == variable))
        .then_some(expression)
    })
}

fn fresh(base: &str, names: &HashSet<&str>) -> String {
    if !names.contains(base) {
        return base.into();
    }
    (2..)
        .map(|suffix| format!("{base}{suffix}"))
        .find(|name| !names.contains(name.as_str()))
        .unwrap()
}

fn normalized(term: &str) -> String {
    term.chars().filter(|ch| !ch.is_whitespace()).collect()
}

fn sides(term: &str, operator: char) -> Option<(&str, &str)> {
    let mut depth = 0i32;
    for (index, ch) in term.char_indices() {
        match ch {
            '(' | '{' | '[' => depth += 1,
            ')' | '}' | ']' => depth -= 1,
            _ if depth == 0 && ch == operator => {
                return Some((&term[..index], &term[index + ch.len_utf8()..]));
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn witness_can_use_the_other_side_of_an_equality() {
        assert_eq!(witness("∃ k : Int, 0 ≤ k ∧ k = n ^ 2"), Some("n ^ 2"));
        assert_eq!(witness("∃ k : Int, n + 1 = k"), Some("n + 1"));
        assert_eq!(witness("∃ k : Int, k = k + 1"), None);
    }

    #[test]
    fn nested_connectives_do_not_look_like_outer_goals() {
        assert_eq!(sides("(P ∧ Q) → R", '∧'), None);
        assert_eq!(sides("(P ∧ Q) → R", '→'), Some(("(P ∧ Q) ", " R")));
    }
}
