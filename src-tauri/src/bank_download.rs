//! Fetch a user-selected public question file. No stored credentials, redirects or cookies.
use reqwest::{redirect::Policy, Client, Url};
use std::{net::IpAddr, time::Duration};

const LIMIT: usize = 16 * 1024 * 1024;
const INVALID: &str = "请使用公网 HTTPS 的 .zqb 文件直链，不含账号、查询参数或跳转。";
const FAILED: &str = "无法取得题库，请检查直链或改用本地文件导入。";
const LARGE: &str = "单份题库不能超过 16 MiB。";

fn public(ip: IpAddr) -> bool {
    let IpAddr::V4(v) = ip else { return false };
    let [a, b, c, _] = v.octets();
    !v.is_private()
        && !v.is_loopback()
        && !v.is_link_local()
        && !v.is_documentation()
        && a > 0
        && a < 224
        && !(a == 100 && (64..128).contains(&b))
        && !(a == 198 && (b == 18 || b == 19))
        && !(a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99)))
}

fn parse(value: &str) -> Result<Url, &'static str> {
    if value.len() > 2048 {
        return Err(INVALID);
    }
    let url = Url::parse(value).map_err(|_| INVALID)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || url.domain().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.path().to_lowercase().ends_with(".zqb")
    {
        return Err(INVALID);
    }
    Ok(url)
}
#[tauri::command]
pub async fn download_question_bank(window: tauri::Webview, address: String) -> crate::R<String> {
    if window.label() != "main" {
        return Err(INVALID.into());
    }
    let url = parse(&address)?;
    let host = url.domain().ok_or(INVALID)?;
    let ip = tokio::time::timeout(Duration::from_secs(6), tokio::net::lookup_host((host, 443)))
        .await
        .map_err(|_| FAILED)?
        .map_err(|_| FAILED)?
        .find(|s| public(s.ip()))
        .ok_or(INVALID)?;
    // Pin the validated address, keep the URL host for TLS.
    let client = Client::builder()
        .no_proxy()
        .https_only(true)
        .resolve(host, ip)
        .redirect(Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| FAILED)?;
    let mut reply = client.get(url).send().await.map_err(|_| FAILED)?;
    if reply.status() != reqwest::StatusCode::OK {
        return Err(FAILED.into());
    }
    if reply.content_length().is_some_and(|n| n > LIMIT as u64) {
        return Err(LARGE.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = reply.chunk().await.map_err(|_| FAILED)? {
        if bytes.len() + chunk.len() > LIMIT {
            return Err(LARGE.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(bytes).map_err(|_| FAILED)?;
    let file: serde_json::Value =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| FAILED)?;
    if file["format"] != "zhishi-questions" || file["version"] != 1 {
        return Err(FAILED.into());
    }
    Ok(text)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_direct_public_files() {
        assert!(parse("https://example.org/questions.zqb").is_ok());
        for value in [
            "http://example.org/a.zqb",
            "https://example.org/a.zqb?t=1",
            "https://example.org/a.html",
            "https://127.0.0.1/a.zqb",
        ] {
            assert!(parse(value).is_err());
        }
        for ip in [
            "127.0.0.1",
            "192.168.1.2",
            "169.254.169.254",
            "100.80.0.1",
            "::1",
            "10.0.0.2",
        ] {
            assert!(!public(ip.parse().unwrap()));
        }
    }
}
