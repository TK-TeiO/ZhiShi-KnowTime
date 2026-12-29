//! Only publish the picker fields. Do not expose CLI configuration, instructions or paths.
use super::{codex_stream::Server, find_codex, pet_codex, R};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::{process::Command, sync::Mutex};

fn valid_effort(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.as_bytes()[0].is_ascii_lowercase()
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"_-".contains(&c))
}

fn catalog(rows: &[Value], config: Option<&Value>) -> Value {
    let mut models = Vec::new();
    let mut default = None;
    let live = config.is_some();
    for row in rows {
        let (id, levels, suggested, key) = if live {
            if row["hidden"] == true {
                continue;
            }
            (
                &row["model"],
                &row["supportedReasoningEfforts"],
                &row["defaultReasoningEffort"],
                "reasoningEffort",
            )
        } else {
            if row["visibility"] != "list" {
                continue;
            }
            (
                &row["slug"],
                &row["supported_reasoning_levels"],
                &row["default_reasoning_level"],
                "effort",
            )
        };
        let Some(id) = id.as_str().filter(|s| pet_codex::valid_model(s)) else {
            continue;
        };
        if models.iter().any(|m: &Value| m["id"] == id) {
            continue;
        }
        let mut efforts = Vec::new();
        for level in levels.as_array().into_iter().flatten() {
            if let Some(effort) = level[key].as_str().filter(|s| valid_effort(s)) {
                // Raw cache entries can include gated levels absent from model/list.
                // Only the active CLI may opt into new or experimental levels.
                if !live
                    && !matches!(
                        effort,
                        "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
                    )
                {
                    continue;
                }
                if !efforts.contains(&effort) {
                    efforts.push(effort);
                }
            }
        }
        if !live && efforts.is_empty() && levels.as_array().is_some_and(|v| !v.is_empty()) {
            continue;
        }
        let suggested = suggested.as_str().filter(|v| efforts.contains(v));
        if live && row["isDefault"] == true {
            default = Some(id);
        }
        models.push(json!({"id":id, "efforts":efforts, "suggested":suggested}));
    }
    // No guessed default from the order of an offline catalog.
    let active = config
        .and_then(|c| c["model"].as_str())
        .or(default)
        .and_then(|id| models.iter().find(|m| m["id"] == id));
    let configured = config
        .and_then(|c| c["model_reasoning_effort"].as_str())
        .filter(|e| {
            active
                .and_then(|m| m["efforts"].as_array())
                .is_some_and(|levels| levels.iter().any(|v| v == *e))
        });
    json!({"models":models, "active":active.map(|m| &m["id"]), "configured":configured, "cached":!live})
}

pub(super) fn from_server(rows: &[Value], config: &Value) -> Value {
    catalog(rows, Some(config))
}

async fn discover() -> Value {
    if let (Some(exe), Ok(dir)) = (find_codex(), tempfile::tempdir()) {
        if let Ok(Ok(list)) =
            tokio::time::timeout(Duration::from_secs(7), Server::catalog(&exe, dir.path())).await
        {
            return list;
        }
    }
    let cache = pet_codex::cached_catalog();
    catalog(
        cache["models"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default(),
        None,
    )
}

// Share discovery with validation. Never launch a new CLI for each click or keystroke.
static MODELS: Mutex<Option<(Instant, Value)>> = Mutex::const_new(None);

#[tauri::command]
pub async fn chat_codex_models(refresh: bool) -> Value {
    let mut state = MODELS.lock().await;
    if let Some((at, models)) = state.as_ref() {
        if !refresh && at.elapsed() < Duration::from_secs(300) {
            return models.clone();
        }
    }
    let models = discover().await;
    *state = Some((Instant::now(), models.clone()));
    models
}

pub(super) struct Choice {
    model: String,
    effort: String,
}

impl Choice {
    fn validate(v: &Value, list: &Value) -> R<Self> {
        let invalid = "当前 Codex 模型或推理强度已不可用，请刷新模型或切回 CLI 默认。";
        let model = v["model"].as_str().ok_or(invalid)?;
        let effort = v["effort"].as_str().ok_or(invalid)?;
        let levels = list["models"]
            .as_array()
            .and_then(|models| models.iter().find(|m| m["id"] == model))
            .and_then(|m| m["efforts"].as_array())
            .ok_or(invalid)?;
        if !(levels.is_empty() && effort.is_empty() || levels.iter().any(|e| e == effort)) {
            return Err(invalid.into());
        }
        Ok(Self {
            model: model.into(),
            effort: effort.into(),
        })
    }

    pub(super) async fn resolve(value: Value) -> R<Self> {
        Self::validate(&value, &chat_codex_models(false).await)
    }

    pub(super) fn apply_turn(&self, params: &mut Value) {
        params["model"] = json!(self.model);
        if !self.effort.is_empty() {
            params["effort"] = json!(self.effort);
        }
    }

    pub(super) fn apply_exec(&self, cmd: &mut Command) {
        pet_codex::apply_args(cmd, &self.model, &self.effort);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn model_capabilities_are_filtered_and_scoped() {
        let rows = json!([
            {"model":"hidden","hidden":true},{"model":"--help"},{"model":"basic","isDefault":true},
            {"model":"math","defaultReasoningEffort":"high","instructions":"private",
             "supportedReasoningEfforts":[{"reasoningEffort":"high"},{"reasoningEffort":"persistent"},
                 {"reasoningEffort":"high"},{"reasoningEffort":"bad=value"}]}
        ]);
        let list = from_server(
            rows.as_array().unwrap(),
            &json!({"model":"math","model_reasoning_effort":"high","other":"private"}),
        );
        assert_eq!(list["active"], "math");
        assert_eq!(list["configured"], "high");
        assert!(!list.to_string().contains("private"));
        assert_eq!(list["models"].as_array().unwrap().len(), 2);
        assert_eq!(list["models"][1]["efforts"], json!(["high", "persistent"]));
        assert_eq!(
            from_server(rows.as_array().unwrap(), &json!({}))["active"],
            "basic"
        );
        for (model, effort) in [
            ("math", "low"),
            ("math", ""),
            ("basic", "high"),
            ("hidden", ""),
            ("--help", ""),
            ("math", "bad=value"),
        ] {
            assert!(Choice::validate(&json!({"model":model,"effort":effort}), &list).is_err());
        }
        let mut args = json!({});
        Choice::validate(&json!({"model":"basic","effort":""}), &list)
            .unwrap()
            .apply_turn(&mut args);
        assert_eq!(args, json!({"model":"basic"}));
    }

    #[test]
    fn offline_model_and_effort_reach_both_transports() {
        let list = catalog(
            &[
                json!({"slug":"text-only","visibility":"list",
            "supported_reasoning_levels":[{"effort":"medium"},{"effort":"xhigh"},{"effort":"persistent"}],
            "default_reasoning_level":"medium"}),
                json!({"slug":"gated","visibility":"list","supported_reasoning_levels":[{"effort":"future"}]}),
                json!({"slug":"private","visibility":"hide"}),
            ],
            None,
        );
        assert!(list["active"].is_null());
        assert_eq!(list["models"].as_array().unwrap().len(), 1);
        assert_eq!(list["models"][0]["efforts"], json!(["medium", "xhigh"]));
        assert!(
            Choice::validate(&json!({"model":"text-only","effort":"persistent"}), &list).is_err()
        );
        let choice =
            Choice::validate(&json!({"model":"text-only","effort":"xhigh"}), &list).unwrap();
        let mut args = json!({"input":[]});
        choice.apply_turn(&mut args);
        assert_eq!(
            args,
            json!({"model":"text-only","effort":"xhigh","input":[]})
        );
        let mut cmd = Command::new("codex");
        choice.apply_exec(&mut cmd);
        assert_eq!(
            cmd.as_std().get_args().collect::<Vec<_>>(),
            [
                "--model",
                "text-only",
                "-c",
                "model_reasoning_effort=\"xhigh\""
            ]
        );
    }
}
