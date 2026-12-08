use serde::Deserialize;
use std::{collections::HashMap, sync::LazyLock};

#[derive(Deserialize)]
struct Rule {
    shapes: Vec<String>,
}

static RULES: LazyLock<HashMap<String, Rule>> =
    LazyLock::new(|| serde_json::from_str(include_str!("rules.json")).expect("valid proof rules"));

pub(crate) fn applies(rule: &str, shape: &str) -> bool {
    RULES
        .get(rule)
        .is_some_and(|rule| rule.shapes.iter().any(|item| item == shape))
}

// Used when only a pretty-printed state is available, such as at the first line
// or when running a checker without step tracing.
pub(crate) fn printed_shape(target: &str) -> &str {
    let target = target.trim();
    if target.starts_with('∀') {
        return "forall";
    }
    if target.starts_with('∃') {
        return "exists";
    }
    for (operator, shape) in [
        ('↔', "iff"),
        ('→', "implication"),
        ('∨', "or"),
        ('∧', "and"),
        ('=', "equality"),
    ] {
        if crate::inline::sides(target, operator).is_some() {
            return shape;
        }
    }
    if target.starts_with('¬') {
        "negation"
    } else {
        ""
    }
}
