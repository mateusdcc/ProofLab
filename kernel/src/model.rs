use crate::language::Reference;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::Read,
    path::PathBuf,
    sync::{LazyLock, Mutex},
    time::Duration,
};

const DEFAULT_MODEL: &str = "hf.co/mradermacher/Kimina-Prover-RL-0.6B-GGUF:Q4_K_M";
static CACHE: LazyLock<Mutex<HashMap<String, Choice>>> = LazyLock::new(|| Mutex::new(load_cache()));
const TACTICS: &[&str] = &[
    "exact",
    "apply",
    "rw",
    "unfold",
    "rfl",
    "omega",
    "grind",
    "simp_all",
    "assumption",
    "constructor",
    "decide",
];

#[derive(Clone, Deserialize, PartialEq, Serialize)]
struct Choice {
    tactic: String,
    reference: String,
}

struct Attempt {
    line: usize,
    key: String,
    choice: Choice,
}

pub(crate) struct Feedback {
    line: usize,
    tactic: String,
    message: String,
}

pub(crate) struct Model {
    enabled: bool,
    pub translated: usize,
    failure: Option<String>,
    entries: Vec<Attempt>,
    feedback: Option<Feedback>,
    active: bool,
}

impl Model {
    pub(crate) fn new(enabled: bool) -> Self {
        Self {
            enabled,
            translated: 0,
            failure: None,
            entries: Vec::new(),
            feedback: None,
            active: false,
        }
    }

    pub(crate) fn set_active(&mut self, active: bool) {
        self.active = active;
    }

    pub(crate) fn with_feedback(mut self, feedback: Option<Feedback>) -> Self {
        self.feedback = feedback;
        self
    }

    pub(crate) fn review(&self, result: &crate::CheckResult) -> Option<Feedback> {
        if self.entries.is_empty() {
            return None;
        }
        let mut cache = CACHE.lock().unwrap();
        let mut retry = None;
        let mut changed = false;
        for attempt in &self.entries {
            let failure = result.diagnostics.iter().find(|diagnostic| {
                diagnostic.source == "Lean 4"
                    && diagnostic.severity == "error"
                    && diagnostic.line == attempt.line
            });
            if let Some(failure) = failure {
                changed |= cache.remove(&attempt.key).is_some();
                if retry.is_none() {
                    retry = Some(Feedback {
                        line: attempt.line,
                        tactic: attempt.choice.tactic.clone(),
                        message: failure.message.chars().take(700).collect(),
                    });
                }
            } else if matches!(result.status, "verified" | "open")
                && cache.get(&attempt.key) != Some(&attempt.choice)
            {
                if cache.len() >= 256 {
                    cache.clear();
                }
                cache.insert(attempt.key.clone(), attempt.choice.clone());
                changed = true;
            }
        }
        if changed {
            let _ = save_cache(&cache);
        }
        retry
    }

    pub(crate) fn translate(
        &mut self,
        cue: &str,
        goal: &str,
        scope: &[Reference],
        cited: &[Reference],
        line: usize,
    ) -> Result<String, (&'static str, &'static str, String)> {
        let model = std::env::var("PROOFLAB_MODEL").unwrap_or_else(|_| DEFAULT_MODEL.into());
        let allowed = if cited.is_empty() { scope } else { cited };
        let mut input = json!({"instruction": cue, "goal": goal, "context": scope, "cited": cited});
        let mut hash = DefaultHasher::new();
        model.hash(&mut hash);
        input.to_string().hash(&mut hash);
        let key = format!("{:016x}", hash.finish());
        let feedback = self
            .feedback
            .as_ref()
            .filter(|feedback| self.active && feedback.line == line);
        let cached = CACHE.lock().unwrap().get(&key).cloned();
        if feedback.is_none()
            && let Some(choice) = cached
            && let Ok(tactic) = choice.render(allowed)
        {
            self.record(line, key, choice);
            return Ok(tactic);
        }
        if !self.enabled {
            return Err((
                "info",
                "Local model",
                "Select Check proof to translate this step with the local model.".into(),
            ));
        }
        if let Some(failure) = &self.failure {
            return Err(("warning", "Local model", failure.clone()));
        }
        let rejected = feedback.map(|feedback| feedback.tactic.as_str());
        if let Some(feedback) = feedback {
            input["lean_feedback"] =
                json!({"rejected_tactic":feedback.tactic,"diagnostic":feedback.message});
        }
        match translate(&model, input, allowed, rejected)
            .and_then(|choice| choice.render(allowed).map(|tactic| (choice, tactic)))
        {
            Ok((choice, tactic)) => {
                self.record(line, key, choice);
                Ok(tactic)
            }
            Err(error) => {
                self.failure = Some(error.clone());
                Err(("warning", "Local model", error))
            }
        }
    }

    fn record(&mut self, line: usize, key: String, choice: Choice) {
        if self.active {
            self.entries.push(Attempt { line, key, choice });
            self.translated += 1;
        }
    }
}

fn cache_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let base = if cfg!(target_os = "macos") {
        home?.join("Library/Caches")
    } else if cfg!(windows) {
        PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
    } else {
        std::env::var_os("XDG_CACHE_HOME")
            .map(PathBuf::from)
            .or_else(|| home.map(|home| home.join(".cache")))?
    };
    Some(base.join("dev.prooflab.desktop/translation-v1.json"))
}

fn load_cache() -> HashMap<String, Choice> {
    let cache = cache_path().and_then(|path| fs::File::open(path).ok());
    cache
        .and_then(|file| serde_json::from_reader(file.take(128_000)).ok())
        .unwrap_or_default()
}

fn save_cache(cache: &HashMap<String, Choice>) -> std::io::Result<()> {
    let Some(path) = cache_path() else {
        return Ok(());
    };
    let directory = path.parent().unwrap();
    fs::create_dir_all(directory)?;
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    serde_json::to_writer(&mut file, cache)?;
    file.persist(path)?;
    Ok(())
}

fn translate(
    model: &str,
    input: Value,
    scope: &[Reference],
    rejected: Option<&str>,
) -> Result<Choice, String> {
    let system = "Translate one ProofScript instruction into the matching Lean tactic as JSON. Select grind for rational or real arithmetic, including linear equations over Rat. Select omega only for integer or natural arithmetic. Select rw only if the equality's left-hand expression occurs in the goal and the user is substituting it. Select exact to cite a matching fact, apply to use an implication, unfold to expand a definition, rfl for reflexivity, simp_all for simplification, grind for propositional reasoning, assumption for a goal identical to a local hypothesis, constructor to split, and decide for closed computable propositions. The reference must be a supplied Lean identifier for exact, apply, rw, or unfold. Otherwise use an empty string. When Lean feedback is provided, choose a different tactic. Return only JSON.";
    let tactics: Vec<_> = TACTICS
        .iter()
        .copied()
        .filter(|tactic| Some(*tactic) != rejected)
        .collect();
    let mut names = vec![""];
    names.extend(scope.iter().map(|reference| reference.lean.as_str()));
    let request = json!({
        "model": model,
        "think": false,
        "stream": false,
        "keep_alive": "30s",
        "format": {
            "type": "object",
            "properties": {
                "tactic": {"type":"string","enum":tactics},
                "reference": {"type":"string","enum":names}
            },
            "required": ["tactic","reference"],
            "additionalProperties": false
        },
        "messages": [
            {"role":"system","content":system},
            {"role":"user","content":input.to_string()}
        ],
        "options":{"temperature":0,"num_predict":100,"num_ctx":2048}
    });
    let response: Value = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .build()
        .post("http://127.0.0.1:11434/api/chat")
        .send_json(request)
        .map_err(|error| match error {
            ureq::Error::Status(404, _) => {
                format!("Install the local translation model with ollama pull {model}.")
            }
            ureq::Error::Transport(_) => {
                "Could not reach the local Ollama server. Start Ollama and check again.".to_string()
            }
            _ => format!("Ollama could not translate the step: {error}"),
        })?
        .into_json()
        .map_err(|error| error.to_string())?;
    let content = response
        .pointer("/message/content")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let choice: Choice = serde_json::from_str(content)
        .map_err(|_| "The model did not return a tactic choice. Rephrase the step.".to_string())?;
    if !tactics.contains(&choice.tactic.as_str()) {
        return Err("The model did not select an available tactic.".into());
    }
    Ok(choice)
}

impl Choice {
    fn render(&self, scope: &[Reference]) -> Result<String, String> {
        match self.tactic.as_str() {
            "exact" | "apply" | "rw" | "unfold" => {
                let reference = scope
                    .iter()
                    .find(|reference| reference.lean == self.reference)
                    .ok_or_else(|| "The model did not select a reference in scope.".to_string())?;
                if self.tactic == "rw" {
                    Ok(format!("rw [{}]", reference.lean))
                } else {
                    Ok(format!("{} {}", self.tactic, reference.lean))
                }
            }
            "rfl" | "omega" | "grind" | "simp_all" | "assumption" | "constructor" | "decide" => {
                Ok(self.tactic.clone())
            }
            _ => Err("The model returned an unsupported tactic.".to_string()),
        }
    }
}
