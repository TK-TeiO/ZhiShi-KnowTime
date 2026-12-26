//! Know when a single ephemeral Codex turn is safe to display, separately from process shutdown.
use super::{cli_error, err, R};
use serde_json::Value;
use std::{path::Path, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Child,
    time::{timeout_at, Instant},
};

const TIMEOUT: &str = "回答超时，请稍后再试";
const NO_FILE: &str = "Codex 已退出，但未能读取回答文件，请检查临时目录权限。";

#[derive(Default)]
struct Turn {
    answer: Option<String>,
    failed: bool,
    errors: Vec<u8>,
}

impl Turn {
    // The CLI can emit intermediate messages. Only the last message of a
    // successful turn is a candidate, and the -o file must independently agree.
    fn event(&mut self, line: &[u8]) -> Option<String> {
        let event = serde_json::from_slice::<Value>(line).ok()?;
        match event["type"].as_str()? {
            "turn.started" => self.answer = None,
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
                self.errors.extend_from_slice(line);
                self.errors.push(b'\n');
            }
            "turn.completed" if !event["error"].is_null() => self.failed = true,
            "turn.completed" if !self.failed => {
                return self.answer.take();
            }
            _ => {}
        }
        None
    }
}

pub(super) async fn receive(mut child: Child, dir: tempfile::TempDir, out: &Path) -> R<String> {
    let deadline = Instant::now() + Duration::from_secs(150);
    let stdout = child.stdout.take().ok_or("无法读取 Codex 输出")?;
    let mut stream = BufReader::new(stdout);
    // wait_with_output still drains stderr concurrently. Both readers and the
    // background cleanup share one deadline, including when a pipe stays open.
    let exit = tokio::spawn(timeout_at(deadline, child.wait_with_output()));
    let mut turn = Turn::default();
    let mut line = Vec::new();
    loop {
        line.clear();
        if timeout_at(deadline, stream.read_until(b'\n', &mut line))
            .await
            .map_err(|_| TIMEOUT)?
            .map_err(err)?
            == 0
        {
            break;
        }
        let Some(expected) = turn.event(&line) else {
            continue;
        };
        // The CLI can create an empty output file before the turn, then write
        // the answer a few milliseconds after emitting turn.completed.
        for ms in [0, 10, 20, 40, 80] {
            if exit.is_finished() {
                break;
            }
            if ms > 0 {
                timeout_at(deadline, tokio::time::sleep(Duration::from_millis(ms)))
                    .await
                    .map_err(|_| TIMEOUT)?;
            }
            if !std::fs::read_to_string(out).is_ok_and(|s| s == expected) {
                continue;
            }
            if exit.is_finished() {
                break;
            }
            // No other process needs the screenshot after the turn. Windows
            // may still hold the working directory open until the CLI exits.
            let _ = std::fs::remove_file(dir.path().join("clip.png"));
            let _ = std::fs::remove_file(out);
            tokio::spawn(async move {
                let _ = timeout_at(
                    deadline,
                    tokio::io::copy(&mut stream, &mut tokio::io::sink()),
                )
                .await;
                let _ = exit.await;
                drop(dir);
            });
            return Ok(expected);
        }
    }

    // Older CLI or a different output format: retain the original exit and
    // final-file checks, never guess at an answer from incomplete events.
    let result = exit
        .await
        .map_err(err)?
        .map_err(|_| TIMEOUT)?
        .map_err(err)?;
    if !result.status.success() || turn.failed {
        return Err(cli_error(
            &result.stderr,
            &turn.errors,
            result.status.code(),
        ));
    }
    std::fs::read_to_string(out).map_err(|_| NO_FILE.into())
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
            assert_eq!(turn.event(line), None);
        }
        assert_eq!(turn.event(COMPLETE).as_deref(), Some("hello"));
        assert_eq!(turn.event(COMPLETE), None);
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
            turn.event(ANSWER);
            assert_eq!(turn.event(line), None);
            assert_eq!(turn.event(COMPLETE), None);
        }
    }

    // Use the test binary itself as a CLI with a controlled shutdown. The
    // parent releases it only after receive() returns the verified answer.
    fn reply_fixture(mode: &std::ffi::OsStr) {
        use std::io::{self, Write};
        assert_eq!(std::fs::read("clip.png").unwrap(), b"mock");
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
                    .kill_on_drop(true)
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped())
                    .spawn()
                    .unwrap();
                let out = path.join("answer.txt");
                let result = receive(child, dir, &out).await;
                if mode == "failed" {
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
            }
        });
    }
}
