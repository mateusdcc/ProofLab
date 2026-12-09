use crate::{Deck, Runtime, lean::Program, warm};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Deserialize, Serialize)]
pub struct Declaration {
    name: String,
    signature: String,
    summary: Option<String>,
    parameters: Vec<Parameter>,
    result: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Parameter {
    pub(crate) name: String,
    pub(crate) r#type: String,
    role: String,
}

impl Declaration {
    pub(crate) fn explicit(&self, slot: usize) -> Option<&Parameter> {
        self.parameters
            .iter()
            .filter(|parameter| parameter.role == "explicit")
            .nth(slot)
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn signature(&self) -> &str {
        &self.signature
    }
}

pub(crate) fn declarations(deck: &Deck, name: &str, exact: bool) -> Vec<Declaration> {
    if name.len() > 160
        || !name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || "_.'".contains(ch))
        || name.is_empty()
        || (!exact && name.len() < 2)
    {
        return Vec::new();
    }
    let mathlib = deck.runtime == Runtime::Mathlib;
    let mut program = Program::new(true, mathlib);
    program.push(
        &format!(
            "#prooflab_lookup \"{name}\"{}",
            if exact { " exact" } else { "" }
        ),
        None,
    );
    let timeout = Duration::from_secs(if mathlib { 45 } else { 18 });
    warm::check(warm::Lane::Full, mathlib, &program.source(), timeout)
        .and_then(Result::ok)
        .and_then(|messages| {
            messages
                .into_iter()
                .find_map(|message| serde_json::from_str(&message.data).ok())
        })
        .unwrap_or_default()
}
