//! Options live with an encrypted model profile. Never merge an unchecked
//! object into an outgoing request or let it select a URL or a credential.
use super::{provider_api::Provider, R};
use serde_json::{json, Value};

pub fn validate(raw: &Value, kind: &str, api: Option<Provider>, model: &str) -> R<Value> {
    let mut out = json!({});
    if raw.is_null() {
        return Ok(out);
    }
    let options = raw.as_object().ok_or("模型选项格式无效。")?;
    if kind != "chat" && !options.is_empty() {
        return Err("语音服务不使用问答参数。".into());
    }
    let adapter = api.filter(|a| a.adapts(model));
    for (k, v) in options {
        let integer = |a, b| v.as_u64().is_some_and(|n| n >= a && n <= b);
        let valid = match k.as_str() {
            "maxTokens" => integer(1, 1_000_000),
            "timeout" => integer(5, 1800),
            "historyTurns" => integer(0, 100),
            "stream" => v.is_boolean(),
            "vision" => {
                v.is_boolean() && !matches!(adapter, Some(Provider::Glm | Provider::OpenRouter))
            }
            "temperature" => {
                adapter.is_none() && v.as_f64().is_some_and(|n| (0.0..=2.0).contains(&n))
            }
            "effort" => adapter.is_some_and(|a| {
                v.as_str()
                    .is_some_and(|s| a.apply_effort(&mut json!({}), "chat", Some(s)).is_ok())
            }),
            "extra" if adapter.is_none() => v.as_object().is_some_and(|o| {
                o.iter().all(|(key, val)| match key.as_str() {
                    "top_p" => val.as_f64().is_some_and(|n| n > 0.0 && n <= 1.0),
                    "frequency_penalty" | "presence_penalty" => {
                        val.as_f64().is_some_and(|n| (-2.0..=2.0).contains(&n))
                    }
                    "seed" => val.as_i64().is_some_and(|n| i32::try_from(n).is_ok()),
                    _ => false,
                })
            }),
            _ => false,
        };
        if !valid {
            return Err("请检查高级设置。仅支持界面列出的参数和范围。".into());
        }
        out[k] = v.clone();
    }
    Ok(out)
}

pub fn apply(
    body: &mut Value,
    options: &Value,
    official: Option<Provider>,
    model: &str,
    scope: &str,
    effort: Option<&str>,
    image: bool,
) -> R<()> {
    let adapted = official.filter(|api| api.adapts(model));
    if image
        && (options["vision"] == false
            || (official.is_some() && adapted.is_none() && options["vision"] != true))
    {
        return Err("这个模型未启用看图，请切换模型或移除图片。".into());
    }
    if let Some(api) = adapted {
        api.check_input(image)?;
        api.apply_effort(body, scope, effort.or_else(|| options["effort"].as_str()))?;
    }
    if matches!(official, Some(Provider::OpenRouter)) && model.ends_with(":free") {
        body["provider"] = json!({"max_price":{"prompt":0,"completion":0,"request":0}});
    }
    if let Some(n) = options.get("maxTokens") {
        body["max_tokens"] = n.clone()
    }
    if let Some(n) = options.get("temperature") {
        body["temperature"] = n.clone()
    }
    if let Some(extra) = options["extra"].as_object() {
        for key in ["top_p", "frequency_penalty", "presence_penalty", "seed"] {
            if let Some(n) = extra.get(key) {
                body[key] = n.clone()
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn options_cannot_override_transport_or_instructions() {
        for k in [
            "messages",
            "key",
            "model",
            "stream",
            "tools",
            "headers",
            "provider",
            "endpoint",
            "authorization",
        ] {
            let raw = json!({"extra":{(k):1}});
            assert!(validate(&raw, "chat", None, "x").is_err());
        }
        for raw in [
            json!({"timeout":1}),
            json!({"historyTurns":-1}),
            json!({"temperature":3}),
            json!({"maxTokens":1.5}),
            json!({"vision":"true"}),
        ] {
            assert!(validate(&raw, "chat", None, "x").is_err());
        }
        let opts=validate(&json!({"historyTurns":3,"maxTokens":96,"stream":false,"extra":{"top_p":0.8},"vision":false}),"chat",None,"x").unwrap();
        let mut body = json!({});
        assert!(apply(&mut body, &opts, None, "x", "chat", None, true).is_err());
        apply(&mut body, &opts, None, "x", "chat", None, false).unwrap();
        assert_eq!(body, json!({"max_tokens":96,"top_p":0.8}));
    }
    #[test]
    fn reasoning_is_scoped_to_adapted_models() {
        let d = Some(Provider::DeepSeek);
        let prefs = json!({"effort":"high"});
        assert!(validate(&prefs, "chat", d, "deepseek-flash").is_ok());
        assert!(validate(&prefs, "chat", d, "other").is_err());
        assert!(validate(&json!({"effort":"medium"}), "chat", d, "deepseek-flash").is_err());
        let mut body = json!({});
        apply(
            &mut body,
            &prefs,
            d,
            "deepseek-flash",
            "chat",
            Some("low"),
            false,
        )
        .unwrap();
        assert_eq!(body["reasoning_effort"], "low");
        let mut other = json!({});
        apply(
            &mut other,
            &json!({}),
            Some(Provider::OpenRouter),
            "z/example:free",
            "chat",
            None,
            false,
        )
        .unwrap();
        assert!(other["reasoning"].is_null());
        assert_eq!(other["provider"]["max_price"]["prompt"], 0);
    }
}
