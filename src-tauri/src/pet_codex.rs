//! Companion model settings stay separate from knowledge chat preferences.
use crate::R;
use serde_json::{json, Value};
use std::{env, fs::File, io::Read, path::PathBuf};
use tokio::process::Command;

pub(super) fn valid_model(id: &str) -> bool {
    (1..=96).contains(&id.len())
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
}

fn valid_effort(level: &str) -> bool {
    matches!(
        level,
        "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    )
}

fn visual_models(cache: &Value) -> Vec<Value> {
    let mut models = Vec::new();
    for model in cache["models"].as_array().into_iter().flatten() {
        let Some(id) = model["slug"].as_str().filter(|s| valid_model(s)) else {
            continue;
        };
        if model["visibility"] != "list"
            || !model["input_modalities"]
                .as_array()
                .is_some_and(|m| m.iter().any(|v| v == "image"))
            || models.iter().any(|m: &Value| m["id"] == id)
        {
            continue;
        }
        let efforts: Vec<_> = model["supported_reasoning_levels"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v["effort"].as_str().filter(|s| valid_effort(s)))
            .collect();
        models.push(json!({"id": id, "efforts": efforts}));
    }
    models
}

// Best effort only. Never return the raw catalog, instructions or local paths.
pub(super) fn cached_catalog() -> Value {
    let home = env::var_os("CODEX_HOME")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join(".codex")));
    let Some(home) = home.filter(|p| p.is_absolute()) else {
        return Value::Null;
    };
    let Ok(file) = File::open(home.join("models_cache.json")) else {
        return Value::Null;
    };
    let mut buf = Vec::new();
    if file.take(8 * 1024 * 1024).read_to_end(&mut buf).is_err() {
        return Value::Null;
    }
    serde_json::from_slice(&buf).unwrap_or_default()
}

#[tauri::command]
pub async fn pet_models() -> Vec<Value> {
    visual_models(&cached_catalog())
}

pub fn configure(cmd: &mut Command, choice: Option<Value>) -> R<()> {
    let Some(choice) = choice else { return Ok(()) };
    let invalid = "桌宠模型或思考强度无效，请在桌宠服务里重新选择。";
    let model = choice["model"].as_str().ok_or(invalid)?;
    let effort = choice["effort"].as_str().ok_or(invalid)?;
    if (!model.is_empty() && !valid_model(model)) || (!effort.is_empty() && !valid_effort(effort)) {
        return Err(invalid.into());
    }
    apply_args(cmd, model, effort);
    Ok(())
}

pub(super) fn apply_args(cmd: &mut Command, model: &str, effort: &str) {
    if !model.is_empty() {
        cmd.arg("--model").arg(model);
    }
    if !effort.is_empty() {
        cmd.arg("-c")
            .arg(format!("model_reasoning_effort=\"{effort}\""));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_only_returns_visible_image_models_and_levels() {
        let entry = json!({"slug":"vision-1", "visibility":"list","input_modalities":["image"],
            "instructions":"omitted","supported_reasoning_levels":[{"effort":"low"},{"effort":"other"}]});
        let mut text = entry.clone();
        text["input_modalities"] = json!(["text"]);
        text["slug"] = json!("text-only");
        let mut hidden = entry.clone();
        hidden["visibility"] = json!("hide");
        hidden["slug"] = json!("private");
        assert_eq!(
            visual_models(&json!({"models":[hidden,text,entry,entry]})),
            vec![json!({"id":"vision-1","efforts":["low"]})]
        );
        assert!(visual_models(&Value::Null).is_empty());
    }

    #[test]
    fn overrides_are_independent_validated_arguments() {
        let mut cmd = Command::new("codex");
        configure(&mut cmd, None).unwrap();
        configure(&mut cmd, Some(json!({"model":"","effort":""}))).unwrap();
        assert_eq!(cmd.as_std().get_args().count(), 0);
        for bad in [
            json!({"model":"--help","effort":"low"}),
            json!({"model":"ok","effort":"low\nother=true"}),
            json!({"model":"bad -c","effort":""}),
        ] {
            assert!(configure(&mut cmd, Some(bad)).is_err());
        }
        configure(&mut cmd, Some(json!({"model":"vision-1","effort":"low"}))).unwrap();
        assert_eq!(
            cmd.as_std().get_args().collect::<Vec<_>>(),
            [
                "--model",
                "vision-1",
                "-c",
                "model_reasoning_effort=\"low\""
            ]
        );
    }
}
