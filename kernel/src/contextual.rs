use crate::{
    Binder, Entry, Runtime,
    completion::{ArgumentCompletion, ArgumentRequest, completions, item},
    inline::{normalized, sides, witness},
    rules,
};
use regex::Regex;
use std::sync::LazyLock;

static REFERENCE_SLOT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^\s*(from|use|exact|apply|rewrite|unfold|cases on|take|chain)\s+|\]\s+(with|in)\s+|,\s+)(\[?[A-Za-z0-9_]*)$").unwrap()
});
static EVIDENCE_SLOT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*apply\s+\[[A-Za-z]\w*\](?:\s+with\s+.+?)?\s+using\s+(?:(?:\[[A-Za-z]\w*\]),\s*)*(\[?[A-Za-z0-9_]*)$").unwrap()
});

pub(crate) fn evidence_completion(before: &str, locals: &[Binder]) -> Option<ArgumentCompletion> {
    let slot = EVIDENCE_SLOT.captures(before)?.get(1)?;
    let prefix = slot.as_str().trim_start_matches('[');
    let cited = &before[..slot.start()];
    let items = locals
        .iter()
        .filter(|local| local.id.starts_with(prefix) && !cited.contains(&format!("[{}]", local.id)))
        .take(32)
        .map(|local| item(&format!("[{}]", local.id), &local.ty))
        .collect();
    Some(completions(before, slot.start(), items))
}

pub(crate) fn case_completion(
    request: &ArgumentRequest,
    names: &[String],
    locals: &[Binder],
) -> Option<ArgumentCompletion> {
    let typed = request.before.trim_start();
    let lower = typed.to_ascii_lowercase();
    if !lower.starts_with("case ") || typed.ends_with(':') {
        return None;
    }
    let indent = request.before.len() - typed.len();
    let branch = request.proof.lines().rev().find_map(|line| {
        let text = line.trim_start();
        if line.len() - text.len() != indent {
            return None;
        }
        let text = text.to_ascii_lowercase();
        (text.starts_with("cases on ")
            || text.starts_with("induct on ")
            || text.trim_end() == "split.")
            .then_some(text)
    });
    let fresh = |name: &str| {
        std::iter::once(name.to_string())
            .chain((2..).map(|suffix| format!("{name}{suffix}")))
            .find(|candidate| locals.iter().all(|local| &local.id != candidate))
            .unwrap()
    };
    let mut items = Vec::new();
    for name in names {
        let tag = name.rsplit('.').next().unwrap_or(name);
        let (label, template) = match (branch.as_deref(), tag) {
            (Some(branch), "zero") if branch.starts_with("induct on ") => {
                ("zero", "Case zero:".into())
            }
            (Some(branch), "succ") if branch.starts_with("induct on ") => (
                "successor",
                format!("Case successor as {}, [{}]:", fresh("k"), fresh("IH")),
            ),
            (Some(branch), "inl") if branch.starts_with("cases on ") => {
                ("left", format!("Case left as [{}]:", fresh("hLeft")))
            }
            (Some(branch), "inr") if branch.starts_with("cases on ") => {
                ("right", format!("Case right as [{}]:", fresh("hRight")))
            }
            (Some("split."), "left") => ("left", "Case left:".into()),
            (Some("split."), "right") => ("right", "Case right:".into()),
            (Some("split."), "mp") => ("forward", "Case forward:".into()),
            (Some("split."), "mpr") => ("backward", "Case backward:".into()),
            _ => continue,
        };
        let entered = lower.strip_prefix("case ").unwrap_or("").trim();
        if label.starts_with(entered) || template.to_ascii_lowercase().starts_with(&lower) {
            items.push(item(&template, "Open Lean case"));
        }
    }
    Some(completions(&request.before, indent, items))
}

pub(crate) fn contextual_steps(
    request: &ArgumentRequest,
    target: &str,
    locals: &[Binder],
    earlier: &[Entry],
    runtime: Runtime,
) -> Option<ArgumentCompletion> {
    let typed = request.before.trim_start();
    let start = request.before.len() - typed.len();
    let lower = typed.to_ascii_lowercase();
    if let Some((query, therefore)) = lower
        .strip_prefix("by ")
        .map(|query| (query, false))
        .or_else(|| lower.rsplit_once(", by ").map(|(_, query)| (query, false)))
        .or_else(|| {
            lower
                .strip_prefix("therefore,")
                .map(|query| (query.trim_start(), true))
        })
        && query
            .chars()
            .all(|ch| ch.is_ascii_alphabetic() || ch == ' ')
    {
        let eq = rules::printed_shape(target) == "equality";
        let arithmetic = !target.is_empty();
        let variants = [
            ("reflexivity", eq, "Compute both sides of an equality"),
            (
                "assumption",
                locals
                    .iter()
                    .any(|h| normalized(&h.ty) == normalized(target)),
                "Use a matching local fact",
            ),
            ("symmetry", eq, "Reverse an equality"),
            (
                "simplification",
                true,
                "Simplify using Lean's rewrite rules",
            ),
            (
                "contradiction",
                !locals.is_empty(),
                "Find inconsistent assumptions",
            ),
            ("arithmetic", arithmetic, "Run Lean's grind tactic"),
            (
                "integer arithmetic",
                arithmetic,
                "Solve linear constraints over Nat or Int",
            ),
            (
                "square nonnegativity",
                arithmetic,
                "Prove nonnegativity of an integer square",
            ),
            ("decide", true, "Evaluate a decidable proposition"),
            ("truth", target == "True", "Prove the proposition True"),
            (
                "excluded middle",
                rules::printed_shape(target) == "or",
                "Prove a statement or its negation",
            ),
            (
                "linear arithmetic",
                runtime == Runtime::Mathlib,
                "Use Mathlib's linarith",
            ),
            (
                "nonlinear arithmetic",
                runtime == Runtime::Mathlib,
                "Use Mathlib's nlinarith",
            ),
            (
                "polynomial identity",
                runtime == Runtime::Mathlib && eq,
                "Normalize polynomial expressions",
            ),
            (
                "numeric normalization",
                runtime == Runtime::Mathlib,
                "Evaluate numeric expressions",
            ),
            (
                "positivity",
                runtime == Runtime::Mathlib,
                "Prove positivity or nonnegativity",
            ),
        ];
        let mut items = variants
            .into_iter()
            .filter(|(name, applicable, _)| {
                name.starts_with(query) && (*applicable || !query.is_empty())
            })
            .map(|(name, _, detail)| {
                item(
                    if therefore && name == "arithmetic" {
                        "algebraically"
                    } else {
                        name
                    },
                    detail,
                )
            })
            .collect::<Vec<_>>();
        if therefore
            && "algebraically".starts_with(query)
            && !items.iter().any(|item| item.label == "algebraically")
        {
            items.push(item("algebraically", "Run Lean's grind tactic"));
        }
        return Some(completions(
            &request.before,
            request.before.len() - query.len(),
            items,
        ));
    }
    if let Some(slot) = REFERENCE_SLOT.captures(&request.before) {
        let command = slot
            .get(1)
            .or_else(|| slot.get(2))
            .map(|m| m.as_str().to_ascii_lowercase());
        let name = slot.get(3)?;
        // A comma belongs to a From clause only when another bracketed reference is being entered.
        if command.is_some() || (lower.starts_with("from ") && name.as_str().starts_with('[')) {
            let prefix = name.as_str().trim_start_matches('[');
            let accepts = |local: &&Binder| match command.as_deref() {
                Some("unfold") => false,
                Some("cases on") => rules::printed_shape(&local.ty) == "or",
                Some("take") => matches!(rules::printed_shape(&local.ty), "and" | "exists"),
                _ => true,
            };
            let items = locals
                .iter()
                .filter(accepts)
                .map(|local| (&local.id, local.ty.as_str()))
                .chain(
                    earlier
                        .iter()
                        .filter(|entry| match command.as_deref() {
                            Some("unfold") => entry.kind == "definition",
                            Some("in" | "cases on" | "take") => false,
                            _ => true,
                        })
                        .map(|entry| {
                            (
                                &entry.id,
                                entry
                                    .goal
                                    .as_deref()
                                    .or(entry.signature.as_deref())
                                    .unwrap_or(""),
                            )
                        }),
                )
                .filter(|(name, _)| name.starts_with(prefix))
                .take(48)
                .map(|(name, ty)| item(&format!("[{name}]"), ty))
                .collect();
            return Some(completions(&request.before, name.start(), items));
        }
    }
    if let Some((after, options)) = [
        ("take ", &["apart as"][..]),
        (
            "from ",
            &["we have", "algebraically.", "therefore,", "by"][..],
        ),
        ("rewrite ", &["backwards", "with", "in"][..]),
        ("apply ", &["with"][..]),
        ("exact ", &["with"][..]),
        ("use lean ", &["with"][..]),
        ("use ", &["with"][..]),
    ]
    .into_iter()
    .find(|(start, _)| lower.starts_with(start))
    {
        let rest = &typed[after.len()..];
        let delimiter = if after == "use lean " {
            " "
        } else if after == "from " {
            "],"
        } else {
            "]"
        };
        if let Some((_, clause)) = rest.split_once(delimiter) {
            let query = clause.trim_start().to_ascii_lowercase();
            if clause.starts_with(' ') || clause.is_empty() {
                let items: Vec<_> = options
                    .iter()
                    .filter(|label| label.starts_with(&query))
                    .map(|label| item(label, "ProofScript clause"))
                    .collect();
                if !items.is_empty() {
                    return Some(completions(
                        &request.before,
                        request.before.len() - query.len(),
                        items,
                    ));
                }
            }
        }
    }
    if let Some(variable) = lower.strip_prefix("induct on ") {
        let items = locals
            .iter()
            .filter(|binder| {
                matches!(binder.ty.as_str(), "Nat" | "ℕ")
                    && binder.id.to_ascii_lowercase().starts_with(variable)
            })
            .map(|binder| item(&binder.id, "Natural-number variable"))
            .collect();
        return Some(completions(
            &request.before,
            start + "Induct on ".len(),
            items,
        ));
    }
    let shape = request
        .goal_shape
        .as_deref()
        .filter(|shape| !shape.is_empty())
        .unwrap_or_else(|| rules::printed_shape(target));
    let matches = |label: &str| label.to_ascii_lowercase().starts_with(&lower);
    let mut items = locals
        .iter()
        .filter_map(|local| {
            let label = if normalized(&local.ty) == normalized(target) && !target.is_empty() {
                format!("Use [{}].", local.id)
            } else if sides(&local.ty, '→')
                .is_some_and(|(_, result)| normalized(result) == normalized(target))
            {
                format!("Apply [{}].", local.id)
            } else {
                return None;
            };
            matches(&label).then(|| item(&label, &local.ty))
        })
        .collect::<Vec<_>>();
    if rules::applies("Witness", shape)
        && let Some(term) = witness(target)
    {
        let label = format!("Witness ({term}).");
        if matches(&label) {
            items.push(item(
                &label,
                "Substitute this value into the existential goal",
            ));
        }
    }
    items.extend(
        [
            (
                "Introduce",
                "Introduce h.",
                "Introduce the domain of the goal",
            ),
            ("Split", "Split.", "Open both proof goals"),
            ("Left", "Left.", "Prove the left disjunct"),
            ("Right", "Right.", "Prove the right disjunct"),
            ("Witness", "Witness", "Supply a value of the bound type"),
        ]
        .into_iter()
        .filter(|(rule, _, _)| rules::applies(rule, shape))
        .filter(|(_, label, _)| label.to_ascii_lowercase().starts_with(&lower))
        .map(|(_, label, detail)| {
            let mut result = item(label, detail);
            if label == "Introduce h." {
                let name = std::iter::once("h".to_string())
                    .chain((2..).map(|suffix| format!("h{suffix}")))
                    .find(|name| locals.iter().all(|local| &local.id != name))
                    .unwrap();
                result.insert = format!("Introduce {name}.");
            }
            result
        }),
    );
    (!items.is_empty()).then(|| completions(&request.before, start, items))
}

#[cfg(test)]
mod tests {
    use crate::{ArgumentRequest, argument_completion};
    use serde_json::json;

    fn suggest(before: &str, proof: &str, case_names: &[&str], goal: &str) -> Vec<String> {
        let request: ArgumentRequest = serde_json::from_value(json!({
            "deck": "[[entries]]\nid=\"t\"\nkind=\"theorem\"\ngoal=\"True\"\n",
            "active": "t", "before": before, "proof": proof, "case_names": case_names,
            "context": [{"id":"h","type":"P"}], "targets": [goal],
        }))
        .unwrap();
        argument_completion(&request).map_or_else(Vec::new, |result| {
            result.items.into_iter().map(|item| item.insert).collect()
        })
    }

    #[test]
    fn case_names_follow_the_active_lean_branches() {
        assert_eq!(
            suggest(
                "Case ",
                "Split.\nCase forward:\n  By assumption.",
                &["mpr"],
                "Q → P"
            ),
            ["Case backward:"]
        );
        assert_eq!(
            suggest("Case r", "Cases on [h].", &["inl", "inr"], "P"),
            ["Case right as [hRight]:"]
        );
        assert_eq!(
            suggest("Case s", "Induct on n.", &["zero", "succ"], "P"),
            ["Case successor as k, [IH]:"]
        );
        assert!(suggest("Case ", "Split.", &[], "P").is_empty());
    }

    #[test]
    fn structural_steps_respect_type_and_precedence() {
        assert_eq!(suggest("Int", "", &[], "P → Q ∧ R"), ["Introduce h2."]);
        assert_eq!(suggest("Sp", "", &[], "P → Q ↔ R ∨ S"), ["Split."]);
        assert!(suggest("Sp", "", &[], "P → Q ∧ R").is_empty());
        assert_eq!(suggest("", "", &[], "P"), ["Use [h]."]);
    }
}
