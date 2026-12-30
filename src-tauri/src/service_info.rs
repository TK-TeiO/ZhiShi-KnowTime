//! Explicit metadata requests. Only fixed official URLs or a sibling
//! /models route derived from a previously approved endpoint are allowed.
use super::{custom_service, provider_api::Provider, R};
use reqwest::{redirect::Policy, Url};
use serde_json::{json, Value};
use std::time::Duration;

fn catalog_url(endpoint: &str) -> R<Url> {
    let unavailable = "未找到标准模型列表地址，可以手动填写模型 ID。";
    let mut url = Url::parse(endpoint).map_err(|_| unavailable)?;
    let path = url.path().trim_end_matches('/');
    let base = [
        "/chat/completions",
        "/audio/transcriptions",
        "/audio/speech",
    ]
    .iter()
    .find_map(|suffix| path.strip_suffix(suffix))
    .ok_or(unavailable)?;
    url.set_path(&format!("{base}/models"));
    Ok(url)
}
fn catalog(value: &Value, key: &str) -> R<Value> {
    let items = value["data"]
        .as_array()
        .ok_or("此服务未提供兼容的模型列表，请手动填写。")?;
    let mut ids = std::collections::BTreeSet::new();
    for row in items {
        if let Some(id) = row["id"].as_str().map(str::trim) {
            if !id.is_empty()
                && id.len() <= 256
                && !id.chars().any(char::is_control)
                && !id.starts_with("sk-")
                && (key.is_empty() || !id.contains(key))
                && !id.contains("://")
            {
                ids.insert(id);
            }
        }
    }
    if ids.is_empty() {
        return Err("没有读到模型名称，可手动填写模型 ID。".into());
    }
    Ok(json!({"models":ids.into_iter().take(4096).collect::<Vec<_>>()}))
}
fn amount(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|x| x.is_finite())
}
fn balances(id: &str, v: &Value) -> R<Value> {
    let mut rows = vec![];
    match id {
        "deepseek" => {
            for value in v["balance_infos"].as_array().into_iter().flatten() {
                if let (Some(unit @ ("CNY" | "USD")), Some(number)) =
                    (value["currency"].as_str(), amount(&value["total_balance"]))
                {
                    rows.push(json!({"unit":unit,"amount":number}));
                }
            }
        }
        "kimi" => {
            if let Some(n) = amount(&v["data"]["available_balance"]) {
                rows.push(json!({"unit":"CNY","amount":n}));
            }
        }
        "openrouter" => {
            if let (Some(total), Some(used)) = (
                amount(&v["data"]["total_credits"]),
                amount(&v["data"]["total_usage"]),
            ) {
                rows.push(json!({"unit":"USD","amount":total-used}));
            }
        }
        _ => {}
    }
    if rows.is_empty() {
        return Err("未取得可用余额，请在该服务的控制台查看。".into());
    }
    Ok(json!({"balances":rows}))
}
#[tauri::command]
pub async fn service_info(
    window: tauri::WebviewWindow,
    id: String,
    rev: String,
    kind: String,
    action: String,
) -> R<Value> {
    if window.label() != "main" {
        return Err("请在主窗口管理服务。".into());
    }
    let (provider, endpoint, key) = if id.starts_with("svc-") {
        let p = custom_service::resolve(&id, &kind, &rev)?;
        (
            p.info["official"].as_str().unwrap_or_default().to_string(),
            p.info["endpoint"].as_str().unwrap_or_default().to_string(),
            p.key,
        )
    } else {
        let api = Provider::resolve(&id)?;
        (id, api.endpoint().to_string(), api.auth("chat")?)
    };
    let url = match action.as_str() {
        "models" if provider.is_empty() => catalog_url(&endpoint)?,
        "models" => Url::parse(
            Provider::resolve(&provider)?
                .catalog()
                .ok_or("此服务请手动填写模型 ID。")?,
        )
        .map_err(|_| "模型地址无效")?,
        "balance" => Url::parse(match provider.as_str() {
            "deepseek" => "https://api.deepseek.com/user/balance",
            "kimi" => "https://api.moonshot.cn/v1/users/me/balance",
            "openrouter" => "https://openrouter.ai/api/v1/credits",
            _ => return Err("该服务请在服务商控制台查看余额。".into()),
        })
        .map_err(|_| "余额地址无效")?,
        _ => return Err("不支持的查询。".into()),
    };
    let local = custom_service::local(&url);
    if !local && url.scheme() != "https" {
        return Err("请检查服务地址。".into());
    }
    let builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(Policy::none());
    let builder = if local { builder.no_proxy() } else { builder };
    let failure = "没有获取到服务信息，请检查连接或手动填写。";
    let mut query = builder.build().map_err(|_| failure)?.get(url);
    if !key.is_empty() && !(provider == "openrouter" && action == "models") {
        query = query.bearer_auth(key.as_str());
    }
    let mut response = query.send().await.map_err(|_| failure)?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 if action == "balance" => {
                "当前密钥没有余额查询权限或已失效，请在服务商控制台查看。".into()
            }
            401 | 403 => "未获准读取模型列表，请检查密钥或手动填写。".into(),
            n => format!("查询未成功（HTTP {n}），已保留原配置。"),
        });
    }
    let mut bytes = Vec::new();
    let limit = if action == "models" {
        8 * 1024 * 1024
    } else {
        64 * 1024
    };
    while let Some(chunk) = response.chunk().await.map_err(|_| failure)? {
        if bytes.len() + chunk.len() > limit {
            return Err("查询结果过大。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let value = serde_json::from_slice(&bytes).map_err(|_| failure)?;
    if action == "models" {
        catalog(&value, &key)
    } else {
        balances(&provider, &value)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_standard_sibling_endpoints() {
        assert_eq!(
            catalog_url("https://example.org/tenant/demo/v1/chat/completions")
                .unwrap()
                .as_str(),
            "https://example.org/tenant/demo/v1/models"
        );
        assert!(catalog_url("https://example.org/send").is_err());
        let listing=catalog(&json!({"data":[{"id":"one"},{"id":"two"},{"id":"one"},{"id":"never-return-this"},{"id":"bad\nmodel"}]}),"never-return-this").unwrap();
        assert_eq!(listing, json!({"models":["one","two"]}));
    }
    #[test]
    fn only_numeric_balances_are_returned() {
        assert_eq!(
            balances(
                "deepseek",
                &json!({"balance_infos":[{"total_balance":"2.10","currency":"CNY"}]})
            )
            .unwrap()["balances"][0]["amount"],
            2.1
        );
        assert_eq!(
            balances("kimi", &json!({"data":{"available_balance":1.28}})).unwrap()["balances"][0]
                ["amount"],
            1.28
        );
        assert_eq!(
            balances(
                "openrouter",
                &json!({"data":{"total_credits":10,"total_usage":7.5}})
            )
            .unwrap()["balances"][0]["amount"],
            2.5
        );
        assert!(balances("openrouter", &json!({"data":{"limit_remaining":400}})).is_err());
    }
}
