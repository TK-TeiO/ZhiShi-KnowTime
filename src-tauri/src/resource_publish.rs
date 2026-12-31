//! Explicit, single-file publication. Never read credentials or targets from private sync.
use crate::R;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Client, Response};
use serde_json::{json, Value};
use std::time::Duration;
use zeroize::Zeroizing;

const LIMIT: usize = 16 * 1024 * 1024;
const INVALID: &str = "请使用知时导出的题库、计划书或笔记文件。";
const REPO: &str = "请填写本人公开、未归档且可写的 GitHub 仓库，格式为 用户名/仓库名。";
const LOGIN: &str = "请使用本人 GitHub 个人访问令牌，并仅为目标仓库授予 Contents 读写权限。";
const NETWORK: &str = "未能核对 GitHub 账号或仓库，请检查网络。";
const UNCERTAIN: &str = "无法确认上传结果。请先检查仓库的 resources 目录，避免重复提交。";

// Only the exported public shapes can cross this boundary. Reject unexpected
// nested data such as local page references, task history and note revisions.
fn public_fields(value: &Value, allowed: &[&str], key: &str) -> bool {
    value.as_object().is_some_and(|fields| {
        fields.iter().all(|(name, v)| {
            if !allowed.contains(&name.as_str()) {
                return false;
            }
            match name.as_str() {
                "bank" => public_fields(
                    v,
                    &[
                        "id",
                        "title",
                        "author",
                        "year",
                        "edition",
                        "questions",
                        "revisionNote",
                    ],
                    key,
                ),
                "questions" => v.as_array().is_some_and(|qs| {
                    (1..=1000).contains(&qs.len())
                        && qs.iter().all(|q| {
                            public_fields(
                                q,
                                &[
                                    "id", "number", "topic", "question", "points", "extras",
                                    "answer", "hint", "volume", "picture", "ai",
                                ],
                                key,
                            )
                        })
                }),
                "rows" => v.as_array().is_some_and(|rows| {
                    rows.iter()
                        .all(|r| public_fields(r, &["name", "level", "target"], key))
                }),
                "extras" | "pictures" => v.as_array().is_some_and(|pics| {
                    pics.iter()
                        .all(|p| p.as_str().is_some_and(|s| !s.contains(key)))
                }),
                _ => match v {
                    Value::String(s) => !s.contains(key),
                    Value::Number(_) | Value::Bool(_) => true,
                    _ => false,
                },
            }
        })
    })
}

fn validate(repo: &str, file: &str, text: &str, key: &str) -> R<()> {
    if text.len() > LIMIT {
        return Err("单个公开文件不能超过 16 MiB。".into());
    }
    if !(20..=256).contains(&key.len())
        || !key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        || repo.contains(key)
        || file.contains(key)
        || text.contains(key)
    {
        return Err(LOGIN.into());
    }
    let (owner, name) = repo.split_once('/').ok_or(REPO)?;
    if !(1..=39).contains(&owner.len())
        || owner.starts_with('-')
        || owner.ends_with('-')
        || !owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        || !(1..=100).contains(&name.len())
        || matches!(name, "." | "..")
        || name.to_ascii_lowercase().ends_with(".git")
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
    {
        return Err(REPO.into());
    }
    let (stem, ext) = file.rsplit_once('.').ok_or(INVALID)?;
    if !(1..=100).contains(&stem.len())
        || !stem.as_bytes()[0].is_ascii_alphanumeric()
        || !stem
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    {
        return Err("文件名请使用 1–100 个英文字母、数字、横杠或下划线，以字母或数字开头。".into());
    }
    let v: Value = serde_json::from_str(text).map_err(|_| INVALID)?;
    let valid = match ext {
        "zqb" => {
            v["format"] == "zhishi-questions"
                && matches!(v["version"].as_u64(), Some(1 | 2))
                && v["bank"]["questions"].is_array()
                && public_fields(&v, &["format", "version", "bank"], key)
        }
        "znote" | "zplan" => {
            v["format"] == "zhishi-template"
                && v["version"] == 1
                && v["title"].is_string()
                && if ext == "znote" {
                    v["kind"] == "note"
                        && v["text"].is_string()
                        && v["pictures"].is_array()
                        && public_fields(
                            &v,
                            &["format", "version", "kind", "title", "text", "pictures"],
                            key,
                        )
                } else {
                    v["kind"] == "plan"
                        && v["target"].is_number()
                        && v["rows"].is_array()
                        && public_fields(
                            &v,
                            &["format", "version", "kind", "title", "target", "rows"],
                            key,
                        )
                }
        }
        _ => false,
    };
    if !valid {
        return Err(INVALID.into());
    }
    Ok(())
}

fn check_owner(user: &Value, meta: &Value, repo: &str) -> R<()> {
    if user["id"].as_u64().is_none()
        || user["id"] != meta["owner"]["id"]
        || meta["visibility"] != "public"
        || meta["private"] != false
        || meta["archived"] != false
        || meta["disabled"] != false
        || meta["permissions"]["push"] != true
        || !meta["full_name"]
            .as_str()
            .is_some_and(|s| repo.eq_ignore_ascii_case(s))
    {
        return Err(REPO.into());
    }
    Ok(())
}

// Never forward response bodies or request errors to the webview.
async fn read(res: reqwest::Result<Response>, created: bool) -> R<Value> {
    let error = if created { UNCERTAIN } else { NETWORK };
    let mut res = res.map_err(|_| error)?;
    match res.status().as_u16() {
        200 if !created => {}
        201 if created => {}
        401 => return Err(LOGIN.into()),
        403 | 429 => return Err("GitHub 拒绝了请求。请检查写入权限、分支保护和请求限额。".into()),
        404 => return Err(REPO.into()),
        409 | 422 if created => {
            return Err("文件名已存在或分支拒绝新增文件。请核对仓库后换用新文件名。".into())
        }
        _ => return Err(error.into()),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| error)? {
        if bytes.len() + chunk.len() > 512 * 1024 {
            return Err(error.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| error.into())
}

fn upload_body(text: &str) -> Value {
    // GitHub requires the existing blob SHA for updates. Deliberately omit it.
    // Supply both identities to avoid using the account's default email address.
    let author = json!({"name":"Zhishi Resources","email":"noreply@localhost"});
    json!({"message":"Publish study resource","content":STANDARD.encode(text),
        "author":author,"committer":author})
}

fn direct_link(reply: &Value, repo: &str, path: &str) -> R<String> {
    if reply["content"]["path"] != path || reply["content"]["type"] != "file" {
        return Err(UNCERTAIN.into());
    }
    let sha = reply["commit"]["sha"]
        .as_str()
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(UNCERTAIN)?;
    Ok(format!(
        "https://raw.githubusercontent.com/{repo}/{sha}/{path}"
    ))
}

#[tauri::command]
pub async fn publish_resource(
    window: tauri::Webview,
    repo: String,
    token: String,
    file_name: String,
    content: String,
) -> R<String> {
    let token = Zeroizing::new(token);
    if window.label() != "main" {
        return Err("请在主窗口投稿。".into());
    }
    let key = token.trim();
    let repo = repo.trim();
    validate(repo, &file_name, &content, key)?;
    let client = Client::builder()
        .user_agent("Zhishi-Resources")
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| NETWORK)?;
    let url = format!("https://api.github.com/repos/{repo}");
    let user = read(
        client
            .get("https://api.github.com/user")
            .bearer_auth(key)
            .send()
            .await,
        false,
    )
    .await?;
    let meta = read(client.get(&url).bearer_auth(key).send().await, false).await?;
    check_owner(&user, &meta, repo)?;
    let path = format!("resources/{file_name}");
    let reply = read(
        client
            .put(format!("{url}/contents/{path}"))
            .bearer_auth(key)
            .json(&upload_body(&content))
            .send()
            .await,
        true,
    )
    .await?;
    direct_link(&reply, repo, &path)
}

#[cfg(test)]
mod tests {
    use super::*;
    const REPOSITORY: &str = "student-a/study.notes";
    const FILE: &str = "lesson-1.znote";
    const NOTE: &str = r#"{"format":"zhishi-template","version":1,"kind":"note","title":"学习笔记","text":"虚构内容","pictures":[]}"#;
    const PLAN: &str = r#"{"format":"zhishi-template","version":1,"kind":"plan","title":"计划","target":30,"rows":[]}"#;
    const SAMPLE: &str = "synthetic_test_value";

    #[test]
    fn bounded_public_files_only() {
        assert!(validate(REPOSITORY, FILE, NOTE, SAMPLE).is_ok());
        assert!(validate(REPOSITORY, "x.zplan", PLAN, SAMPLE).is_ok());
        assert!(validate(
            REPOSITORY,
            "x.zplan",
            &PLAN.replace("[]", r#"[{"logs":[]}]"#),
            SAMPLE
        )
        .is_err());
        assert!(validate(
            REPOSITORY,
            FILE,
            &NOTE.replace("虚构内容", r#"synthetic_test_valu\u0065"#),
            SAMPLE
        )
        .is_err());
        for version in [1, 2] {
            let bank =
                json!({"format":"zhishi-questions","version":version,"bank":{"questions":[{}]}});
            assert!(validate(REPOSITORY, "x.zqb", &bank.to_string(), SAMPLE).is_ok());
            let private = bank.to_string().replace("{}", r#"{"source":{"page":3}}"#);
            assert!(validate(REPOSITORY, "x.zqb", &private, SAMPLE).is_err());
        }
        for repo in ["a/..", "x/y/z", "x/y#z", "x@y/z", "me/x?y", "x/y.git"] {
            assert!(validate(repo, FILE, NOTE, SAMPLE).is_err());
        }
        for file in [
            "a.zplan",
            "x.zqb",
            ".znote",
            "../x.znote",
            "a%2fb.znote",
            "a.json",
        ] {
            assert!(validate(REPOSITORY, file, NOTE, SAMPLE).is_err());
        }
        assert!(validate(REPOSITORY, FILE, &" ".repeat(LIMIT + 1), SAMPLE).is_err());
        assert!(validate(REPOSITORY, FILE, NOTE, "invalid").is_err());
        let with_key = NOTE.replace("}", &format!(r#","body":"{SAMPLE}"}}"#));
        assert!(validate(REPOSITORY, FILE, &with_key, SAMPLE).is_err());
    }

    #[test]
    fn public_owner_and_create_only() {
        let user = json!({"id":12});
        let meta = json!({"full_name":REPOSITORY,"owner":{"id":12},"visibility":"public",
            "private":false,"archived":false,"disabled":false,"permissions":{"push":true}});
        assert!(check_owner(&user, &meta, REPOSITORY).is_ok());
        assert!(check_owner(&user, &meta, "other/repo").is_err());
        assert!(check_owner(&json!({"id":13}), &meta, REPOSITORY).is_err());
        for key in [
            "private",
            "visibility",
            "permissions",
            "archived",
            "disabled",
        ] {
            let mut changed = meta.clone();
            changed[key] = Value::Null;
            assert!(check_owner(&user, &changed, REPOSITORY).is_err());
        }
        let body = upload_body(NOTE);
        assert!(body.get("sha").is_none());
        assert_eq!(body["content"], STANDARD.encode(NOTE));
        let path = "resources/lesson-1.znote";
        let sha = "a".repeat(40);
        let mut reply = json!({"content":{"path":path,"type":"file","download_url":"https://example.org"},
            "commit":{"sha":sha}});
        assert_eq!(
            direct_link(&reply, REPOSITORY, path).unwrap(),
            format!("https://raw.githubusercontent.com/{REPOSITORY}/{sha}/{path}")
        );
        assert!(direct_link(&reply, REPOSITORY, "resources/other.znote").is_err());
        reply["commit"]["sha"] = json!("../main");
        assert!(direct_link(&reply, REPOSITORY, path).is_err());
    }
}
