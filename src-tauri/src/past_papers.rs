// An explicit choice of a pinned upstream release, never an arbitrary URL.
use crate::R;
use reqwest::{redirect::Policy, Client};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Cursor, Read},
    time::Duration,
};
type Assets = HashMap<String, (String, usize, String)>;
const SOURCE: &str = include_str!("../../src/pastPaperSources.json");
const UNAVAILABLE: &str = "未能下载原资料。请检查 GitHub 连接，或从原发布页下载并选择本地文件。";
const CHANGED: &str = "原资料大小或摘要不符，已停止转换。请使用指定版本的文件。";
fn assets() -> Assets {
    serde_json::from_str(SOURCE).expect("paper source manifest")
}
fn valid(bytes: &[u8], size: usize, hash: &str) -> bool {
    bytes.len() == size
        && Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
            == hash
}
async fn download(name: &str) -> R<Vec<u8>> {
    let mut list = assets();
    let (tag, size, digest) = list.remove(name).ok_or(CHANGED)?;
    let url = format!("https://github.com/CHNragdoll/anki-pipeline/releases/download/{tag}/{name}");
    let client = Client::builder()
        .https_only(true)
        .user_agent("ZhiShi-Paper")
        .timeout(Duration::from_secs(150))
        .connect_timeout(Duration::from_secs(15))
        .redirect(Policy::custom(|a| {
            let u = a.url();
            if a.previous().len() < 4
                && u.scheme() == "https"
                && u.port_or_known_default() == Some(443)
                && matches!(
                    u.host_str(),
                    Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com")
                )
            {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .build()
        .map_err(|_| UNAVAILABLE)?;
    let mut response = client.get(url).send().await.map_err(|_| UNAVAILABLE)?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(UNAVAILABLE.into());
    }
    let mut bytes = Vec::with_capacity(size);
    while let Some(part) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if bytes.len() + part.len() > size {
            return Err(CHANGED.into());
        }
        bytes.extend_from_slice(&part);
    }
    if !valid(&bytes, size, &digest) {
        return Err(CHANGED.into());
    }
    Ok(bytes)
}
#[tauri::command]
pub async fn fetch_paper(window: tauri::Webview, name: String) -> R<tauri::ipc::Response> {
    if window.label() != "main" {
        return Err(UNAVAILABLE.into());
    }
    Ok(tauri::ipc::Response::new(download(&name).await?))
}

// Only the exact signed-off 2027 archives are accepted. Extract two known
// entries in memory. No file paths from the zip reach the filesystem.
#[tauri::command]
pub fn unpack_paper(
    window: tauri::Webview,
    request: tauri::ipc::Request<'_>,
) -> R<tauri::ipc::Response> {
    if window.label() != "main" {
        return Err(UNAVAILABLE.into());
    }
    let subject = request
        .headers()
        .get("x-subject")
        .and_then(|v| v.to_str().ok())
        .ok_or(CHANGED)?;
    let title = match subject {
        "math1" => "数学（一）",
        "math2" => "数学（二）",
        "english1" => "英语（一）",
        "english2" => "英语（二）",
        "politics" => "思想政治理论",
        "cs408" => "计算机学科专业基础",
        _ => return Err(CHANGED.into()),
    };
    let tauri::ipc::InvokeBody::Raw(raw) = request.body() else {
        return Err(CHANGED.into());
    };
    let name = if subject == "cs408" {
        "2027-408.zip"
    } else {
        "2027-math-politics-english.zip"
    };
    let (_, size, hash) = assets().remove(name).ok_or(CHANGED)?;
    if !valid(raw, size, &hash) {
        return Err(CHANGED.into());
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(raw)).map_err(|_| CHANGED)?;
    let mut result = Vec::new();
    for suffix in ["真题试卷", "答案速查"] {
        let dir = if subject == "cs408" {
            String::new()
        } else {
            format!("{title}/")
        };
        let path = format!("{dir}2027年{title}{suffix}.pdf");
        let entry = zip.by_name(&path).map_err(|_| CHANGED)?;
        let n = entry.size();
        if n > 16 * 1024 * 1024 {
            return Err(CHANGED.into());
        }
        result.extend_from_slice(&(n as u32).to_le_bytes());
        if entry
            .take(n + 1)
            .read_to_end(&mut result)
            .map_err(|_| CHANGED)?
            != n as usize
        {
            return Err(CHANGED.into());
        }
    }
    Ok(tauri::ipc::Response::new(result))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_unknown_file_before_network() {
        tauri::async_runtime::block_on(async {
            assert!(download("https://example.org/book.pdf").await.is_err());
            assert!(download("../all-cs408-questions.pdf").await.is_err());
        });
        for (name, (tag, size, hex)) in assets() {
            assert!(name
                .bytes()
                .chain(tag.bytes())
                .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b)));
            assert!(size <= 50 * 1024 * 1024 && size > 0);
            assert_eq!(hex.len(), 64);
            assert!(!valid(b"invalid", 7, &hex));
        }
    }
}
