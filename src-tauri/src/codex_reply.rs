//! A single Codex turn owns its process, pipes, cancellation and temporary files.
use super::{cli_error, err, R};
use futures_util::future::{try_join4, AbortHandle, AbortRegistration, Abortable};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        LazyLock, Mutex,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout},
    sync::oneshot,
};

const NO_FILE: &str = "Codex 已退出，但未能读取回答文件，请检查临时目录权限。";
const CHAT_LIMIT: Duration = Duration::from_secs(15 * 60);
const SHORT_LIMIT: Duration = Duration::from_secs(150);
const CANCELLED: &str = "codex_cancelled";

// Only channel ids and stop handles live here. Each chat gets a new channel.
static ACTIVE: LazyLock<Mutex<HashMap<u32, AbortHandle>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(super) fn stop(id: u32) -> bool {
    let Ok(active) = ACTIVE.lock() else {
        return false;
    };
    let Some(handle) = active.get(&id) else {
        return false;
    };
    handle.abort();
    true
}

pub(super) struct Request {
    id: Option<u32>,
    limit: Duration,
    long_chat: bool,
    progress: Box<dyn Fn(&'static str) + Send + Sync>,
    cancel: Option<AbortRegistration>,
}

impl Request {
    pub(super) fn short() -> Self {
        Self {
            id: None,
            limit: SHORT_LIMIT,
            long_chat: false,
            progress: Box::new(|_| {}),
            cancel: None,
        }
    }

    pub(super) fn chat(
        id: u32,
        progress: impl Fn(&'static str) + Send + Sync + 'static,
    ) -> R<Self> {
        let (handle, cancel) = AbortHandle::new_pair();
        {
            let mut active = ACTIVE.lock().map_err(|_| "无法登记问答请求")?;
            if active.contains_key(&id) {
                return Err("请求已在进行中".into());
            }
            active.insert(id, handle);
        }
        let request = Self {
            id: Some(id),
            limit: CHAT_LIMIT,
            long_chat: true,
            progress: Box::new(progress),
            cancel: Some(cancel),
        };
        (request.progress)("starting");
        Ok(request)
    }
    pub(super) fn pet(id: u32, progress: impl Fn(&'static str) + Send + Sync + 'static) -> R<Self> {
        let mut request = Self::chat(id, progress)?;
        request.limit = SHORT_LIMIT;
        request.long_chat = false;
        Ok(request)
    }

    // A stopped connection must never proceed to turn/start or the fallback.
    // Keep the same registration for the whole lifetime, including exec.
    pub(super) async fn setup<T>(&self, task: impl std::future::Future<Output = T>) -> R<T> {
        let mut task = std::pin::pin!(task);
        let handle = self.cancel.as_ref().ok_or(CANCELLED)?.handle();
        while !handle.is_aborted() {
            if let Ok(value) = tokio::time::timeout(Duration::from_millis(80), task.as_mut()).await
            {
                if !handle.is_aborted() {
                    return Ok(value);
                }
            }
        }
        Err(CANCELLED.into())
    }
    pub(super) async fn api(
        mut self,
        task: impl std::future::Future<Output = R<String>>,
    ) -> R<String> {
        match self.cancel.take() {
            Some(cancel) if self.long_chat => {
                match tokio::time::timeout(self.limit, Abortable::new(task, cancel)).await {
                    Ok(Ok(reply)) => reply,
                    Ok(Err(_)) => Err(CANCELLED.into()),
                    Err(_) => Err("等待回答超过 15 分钟，未保存未完成的回答。".into()),
                }
            }
            Some(cancel) => Abortable::new(task, cancel)
                .await
                .unwrap_or_else(|_| Err("已停止桌宠提问".into())),
            None => task.await,
        }
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        if let Some(id) = self.id {
            if let Ok(mut active) = ACTIVE.lock() {
                active.remove(&id);
            }
        }
    }
}
#[derive(Default)]
struct Turn {
    answer: Option<String>,
    failed: bool,
    errors: Vec<u8>,
}

impl Turn {
    // The CLI can emit intermediate messages. Only the last message of a
    // successful turn is a candidate, and the -o file must independently agree.
    fn event(&mut self, line: &[u8], notify: &dyn Fn(&'static str)) -> Option<String> {
        let event = serde_json::from_slice::<Value>(line).ok()?;
        match event["type"].as_str()? {
            "turn.started" => {
                self.answer = None;
                notify("waiting");
            }
            "item.completed" if event["item"]["type"] == "agent_message" => {
                let item = &event["item"];
                self.answer = item["text"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .filter(|_| item["phase"].is_null() || item["phase"] == "final_answer")
                    .map(str::to_owned);
            }
            "turn.failed" | "error" => {
                self.answer = None;
                self.failed |= event["type"] == "turn.failed";
                if !self.failed
                    && event["message"]
                        .as_str()
                        .is_some_and(|s| s.to_ascii_lowercase().contains("reconnect"))
                {
                    notify("reconnecting");
                }
                self.errors.extend_from_slice(line);
                self.errors.push(b'\n');
            }
            "turn.completed" if !event["error"].is_null() => self.failed = true,
            "turn.completed" if !self.failed => {
                notify("finishing");
                return self.answer.take();
            }
            _ => {}
        }
        None
    }
}

type Reply = Option<oneshot::Sender<R<String>>>;

async fn read_events(
    stdout: ChildStdout,
    out: &Path,
    request: &Request,
    exited: &AtomicBool,
    reply: &mut Reply,
) -> std::io::Result<Turn> {
    let mut stream = BufReader::new(stdout);
    let mut turn = Turn::default();
    let mut line = Vec::new();
    loop {
        line.clear();
        if stream.read_until(b'\n', &mut line).await? == 0 {
            break;
        }
        let Some(expected) = turn.event(&line, &*request.progress) else {
            continue;
        };
        // The output file may be empty for a few milliseconds after turn.completed.
        for ms in [0, 10, 20, 40, 80] {
            if exited.load(Ordering::Acquire) {
                break;
            }
            if ms > 0 {
                tokio::time::sleep(Duration::from_millis(ms)).await;
            }
            if !std::fs::read_to_string(out).is_ok_and(|s| s == expected) {
                continue;
            }
            if exited.load(Ordering::Acquire) {
                break;
            }
            let _ = std::fs::remove_file(out.with_file_name("clip.png"));
            let _ = std::fs::remove_file(out);
            if let Some(tx) = reply.take() {
                let _ = tx.send(Ok(expected));
            }
            tokio::io::copy(&mut stream, &mut tokio::io::sink()).await?;
            return Ok(turn);
        }
    }
    Ok(turn)
}

pub(super) async fn receive(
    mut child: Child,
    dir: tempfile::TempDir,
    prompt: String,
    mut request: Request,
) -> R<String> {
    let stdout = child.stdout.take().ok_or("无法读取 Codex 输出")?;
    let mut stderr = child.stderr.take().ok_or("无法读取 Codex 状态")?;
    let mut stdin = child.stdin.take().ok_or("无法连接 Codex")?;
    let out = dir.path().join("answer.txt");
    let (tx, rx) = oneshot::channel();
    // Keep one owner of the child through cancellation, timeout and cleanup.
    // The response can reach the UI before process shutdown, but never twice.
    tokio::spawn(async move {
        let mut reply = Some(tx);
        let mut errors = Vec::new();
        let exited = AtomicBool::new(false);
        let cancel = request
            .cancel
            .take()
            .unwrap_or_else(|| AbortHandle::new_pair().1);
        let operation = try_join4(
            async {
                let result = child.wait().await;
                exited.store(true, Ordering::Release);
                result
            },
            async move { stdin.write_all(prompt.as_bytes()).await },
            stderr.read_to_end(&mut errors),
            read_events(stdout, &out, &request, &exited, &mut reply),
        );
        let outcome = tokio::time::timeout(request.limit, Abortable::new(operation, cancel)).await;
        let result = match outcome {
            Err(_) if request.long_chat => {
                Err("知时已等待 15 分钟，仍未收到完整回答。问题已保留，可重试或切换服务。".into())
            }
            Err(_) => Err("回答超时，请稍后再试".into()),
            Ok(Err(_)) => Err(CANCELLED.into()),
            Ok(Ok(Err(e))) => Err(err(e)),
            Ok(Ok(Ok((status, _, _, turn)))) => {
                if reply.is_none() {
                    return;
                }
                if !status.success() || turn.failed {
                    Err(cli_error(&errors, &turn.errors, status.code()))
                } else {
                    std::fs::read_to_string(out).map_err(|_| NO_FILE.into())
                }
            }
        };
        if !exited.load(Ordering::Acquire) {
            let _ = child.kill().await;
        }
        drop(child);
        drop(request);
        drop(dir);
        if let Some(tx) = reply {
            let _ = tx.send(result);
        }
    });
    rx.await.map_err(|_| "未能读取 Codex 回答")?
}
#[cfg(test)]
mod tests {
    use super::*;

    const ANSWER: &[u8] =
        br#"{"type":"item.completed","item":{"type":"agent_message","text":"hello"}}"#;
    const COMPLETE: &[u8] = br#"{"type":"turn.completed"}"#;

    #[test]
    fn only_a_completed_turn_has_an_answer() {
        let mut turn = Turn::default();
        for line in [
            b"unrelated log".as_slice(),
            br#"{"type":"item.completed","item":{"type":"agent_message","text":"draft","phase":"commentary"}}"#,
            COMPLETE,
            br#"{"type":"item.completed","item":{"type":"reasoning","text":"private"}}"#,
            COMPLETE,
            br#"{"type":"item.completed","item":{"type":"agent_message","text":"earlier"}}"#,
            ANSWER,
        ] {
            assert_eq!(turn.event(line, &|_| {}), None);
        }
        assert_eq!(turn.event(COMPLETE, &|_| {}).as_deref(), Some("hello"));
        assert_eq!(turn.event(COMPLETE, &|_| {}), None);
    }

    #[test]
    fn failed_or_restarted_turn_never_returns_a_stale_message() {
        for line in [
            br#"{"type":"turn.started"}"#.as_slice(),
            br#"{"type":"error","message":"connection"}"#,
            br#"{"type":"turn.failed","error":{"message":"usage limit"}}"#,
            br#"{"type":"turn.completed","error":{"message":"error"}}"#,
        ] {
            let mut turn = Turn::default();
            turn.event(ANSWER, &|_| {});
            assert_eq!(turn.event(line, &|_| {}), None);
            assert_eq!(turn.event(COMPLETE, &|_| {}), None);
        }
    }

    #[test]
    fn stop_pet_drops_only_its_own_pending_api() {
        tauri::async_runtime::block_on(async {
            let request = Request::pet(211, |_| {}).unwrap();
            let chat = Request::chat(212, |_| {}).unwrap();
            assert_eq!(request.limit, SHORT_LIMIT);
            let task = tokio::spawn(request.api(std::future::pending()));
            tokio::task::yield_now().await;
            assert!(stop(211));
            let result = tokio::time::timeout(Duration::from_secs(1), task)
                .await
                .unwrap()
                .unwrap();
            assert!(result.unwrap_err().contains("停止"));
            assert!(!stop(211));
            assert!(!chat.cancel.as_ref().unwrap().handle().is_aborted());
        });
    }

    #[test]
    fn cancel_during_setup_prevents_starting_or_resending() {
        tauri::async_runtime::block_on(async {
            let req = Request::chat(530, |_| {}).unwrap();
            let task = tokio::spawn(async move { req.setup(std::future::pending::<()>()).await });
            tokio::task::yield_now().await;
            assert!(stop(530));
            let result = tokio::time::timeout(Duration::from_secs(2), task)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(result.unwrap_err(), CANCELLED);
            assert!(!stop(530));
        });
    }
    #[test]
    fn stop_is_scoped_to_one_request() {
        let one = Request::chat(71, |_| {}).unwrap();
        let other = Request::chat(72, |_| {}).unwrap();
        assert!(Request::chat(71, |_| {}).is_err());
        assert!(stop(71));
        assert!(one.cancel.as_ref().unwrap().handle().is_aborted());
        assert!(!other.cancel.as_ref().unwrap().handle().is_aborted());
        drop(one);
        assert!(!stop(71));
        assert_eq!(Request::short().limit, Duration::from_secs(150));
    }

    // Use the test binary itself as a CLI with a controlled shutdown. The
    // parent releases it only after receive() returns the verified answer.
    fn reply_fixture(mode: &std::ffi::OsStr) {
        use std::io::{self, Write};
        assert_eq!(std::fs::read("clip.png").unwrap(), b"mock");
        if mode == "cancel" || mode == "timeout" {
            std::fs::write("answer.txt", "incomplete").unwrap();
            println!("\n{{\"type\":\"turn.started\"}}");
            io::stdout().flush().unwrap();
            std::thread::sleep(Duration::from_secs(8));
            return;
        }
        if mode == "failed" {
            std::fs::write("answer.txt", "partial").unwrap();
            io::stderr().write_all(&vec![b'x'; 128 * 1024]).unwrap();
            println!(
                r#"
{{"type":"turn.failed","error":{{"message":"usage limit"}}}}"#
            );
            return;
        }
        if mode == "legacy" {
            std::fs::write("answer.txt", "legacy reply").unwrap();
            return;
        }
        std::fs::write("answer.txt", "hel").unwrap();
        println!(
            "\n{}\n{}",
            std::str::from_utf8(ANSWER).unwrap(),
            std::str::from_utf8(COMPLETE).unwrap()
        );
        io::stdout().flush().unwrap();
        if mode == "mismatch" {
            std::fs::write("answer.txt", "different final reply").unwrap();
            return;
        }
        std::thread::sleep(Duration::from_millis(15));
        std::fs::write("answer.txt", "hello").unwrap();
        for _ in 0..300 {
            if Path::new("finish").exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("waited for process exit before returning the answer");
    }

    #[test]
    fn verified_answer_precedes_exit_and_temp_files_are_cleaned() {
        if let Some(mode) = std::env::var_os("ZHISHI_TEST_REPLY") {
            return reply_fixture(&mode);
        }
        tauri::async_runtime::block_on(async {
            for (mode, expected) in [
                ("cancel", ""),
                ("timeout", ""),
                ("failed", ""),
                ("legacy", "legacy reply"),
                ("mismatch", "different final reply"),
                ("fast", "hello"),
            ] {
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().to_owned();
                std::fs::write(path.join("clip.png"), b"mock").unwrap();
                let child = tokio::process::Command::new(std::env::current_exe().unwrap())
                    .args([
                        "--exact",
                        "codex_reply::tests::verified_answer_precedes_exit_and_temp_files_are_cleaned",
                        "--nocapture",
                    ])
                    .env("ZHISHI_TEST_REPLY", mode)
                    .current_dir(&path)
                    .kill_on_drop(true).stdin(std::process::Stdio::piped())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped())
                    .spawn()
                    .unwrap();
                let out = path.join("answer.txt");
                let mut request = Request::chat(91, move |phase| {
                    if mode == "cancel" && phase == "waiting" {
                        assert!(stop(91));
                    }
                })
                .unwrap();
                assert!(request.limit > Duration::from_secs(150));
                if mode == "timeout" {
                    request.limit = Duration::from_millis(250);
                }
                let result = receive(child, dir, "test".into(), request).await;
                if mode == "cancel" {
                    assert_eq!(result.unwrap_err(), CANCELLED);
                } else if mode == "timeout" {
                    assert!(result.unwrap_err().contains("15 分钟"));
                } else if mode == "failed" {
                    assert!(result.unwrap_err().contains("用量"));
                } else {
                    assert_eq!(result.unwrap(), expected);
                }
                if mode == "fast" {
                    assert!(!out.exists() && !path.join("clip.png").exists());
                    std::fs::write(path.join("finish"), b"ok").unwrap();
                    for _ in 0..100 {
                        if !path.exists() {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                }
                assert!(!path.exists());
                assert!(!stop(91));
            }
        });
    }
}
