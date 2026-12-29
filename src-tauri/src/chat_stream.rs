//! Parse only Chat Completions answer text. Do not forward upstream frames,
//! reasoning, tool calls, usage or error details to the webview.
use super::{Notify, R};
use serde_json::{json, Value};

const INVALID: &str = "无法读取问答响应，请检查接口是否兼容 Chat Completions。";
const INTERRUPTED: &str = "回答中断，未保存不完整的内容。请检查网络后重试。";
const FAILED: &str = "服务未能完成回答，请检查模型、额度或输入内容后重试。";
const LIMIT: usize = 8_000_000;

#[derive(Default)]
struct Decoder {
    line: Vec<u8>,
    cr: bool,
    data: String,
    answer: String,
    thinking: bool,
    whole: bool,
    finished: bool,
    done: bool,
    bytes: usize,
}

impl Decoder {
    fn push(&mut self, chunk: &[u8], send: &Notify) -> R<()> {
        self.bytes += chunk.len();
        if self.bytes > LIMIT {
            return Err("回答过长，请尝试分次提问。".into());
        }
        for &byte in chunk {
            if self.done {
                break;
            }
            let skip = self.cr && byte == b'\n';
            self.cr = byte == b'\r';
            if skip {
                continue;
            }
            if matches!(byte, b'\r' | b'\n') {
                self.end_line(send)?;
            } else {
                self.line.push(byte);
            }
        }
        Ok(())
    }
    fn end_line(&mut self, send: &Notify) -> R<()> {
        let line = std::str::from_utf8(&self.line)
            .map_err(|_| INVALID)?
            .trim_start_matches('\u{feff}');
        if self.whole || line.trim_start().starts_with('{') && self.data.is_empty() {
            // Some compatible endpoints answer stream:true with ordinary JSON.
            self.whole = true;
            self.data.push_str(line);
            self.data.push('\n');
        } else if let Some(data) = line.strip_prefix("data:") {
            if !self.data.is_empty() {
                self.data.push('\n');
            }
            self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
        } else if line.is_empty() && !self.data.is_empty() {
            self.frame(send)?;
        }
        self.line.clear();
        Ok(())
    }
    fn frame(&mut self, send: &Notify) -> R<()> {
        let data = std::mem::take(&mut self.data);
        if data.trim() == "[DONE]" {
            self.done = true;
            return Ok(());
        }
        let v: Value = serde_json::from_str(&data).map_err(|_| INVALID)?;
        if !v["error"].is_null() {
            return Err(FAILED.into());
        }
        let choices = v["choices"].as_array().ok_or(INVALID)?;
        let Some(choice) = choices
            .iter()
            .find(|c| c["index"].as_u64().unwrap_or(0) == 0)
        else {
            return Ok(());
        };
        match choice["finish_reason"].as_str() {
            Some("stop") => self.finished = true,
            Some("length") => return Err("回答达到模型长度上限，请缩小问题范围或分次提问。".into()),
            Some(_) => return Err(FAILED.into()),
            None => {}
        }
        // Signal the phase once without forwarding any private reasoning.
        if !self.thinking
            && self.answer.is_empty()
            && ["reasoning_content", "reasoning"].iter().any(|field| {
                choice["delta"][*field].as_str().is_some_and(|s| !s.is_empty())
            })
        {
            self.thinking = true;
            send(json!("thinking"));
        }
        if let Some(text) = choice["message"]["content"].as_str() {
            self.answer = text.to_owned();
            self.finished = true;
        } else if let Some(delta) = choice["delta"]["content"]
            .as_str()
            .filter(|s| !s.is_empty())
        {
            self.answer.push_str(delta);
            send(json!({"delta":delta}));
        }
        Ok(())
    }
    fn finish(mut self, send: &Notify) -> R<String> {
        if !self.line.is_empty() {
            self.end_line(send)?;
        }
        if !self.data.is_empty() {
            self.frame(send)?;
        }
        if !self.done && !self.finished {
            return Err(INTERRUPTED.into());
        }
        if self.answer.trim().is_empty() {
            return Err("未收到回答正文，请重试或切换模型。".into());
        }
        Ok(self.answer)
    }
}

pub(super) async fn read(mut response: reqwest::Response, send: Notify) -> R<String> {
    let mut stream = Decoder::default();
    while !stream.done {
        let Some(bytes) = response.chunk().await.map_err(|_| INTERRUPTED)? else {
            break;
        };
        stream.push(&bytes, &send)?;
    }
    stream.finish(&send)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    #[test]
    fn byte_boundaries_keep_only_the_first_answer() {
        let events = Arc::new(Mutex::new(vec![]));
        let captured = events.clone();
        let send: Notify = Arc::new(move |v| captured.lock().unwrap().push(v));
        let mut stream = Decoder::default();
        let frames=concat!("\u{feff}: ping\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"secret\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"still private\"}}]}\n\n",
            "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"你好🌙\"}},{\"index\":1,\"delta\":{\"content\":\"no\"}}]}\r\n\r\n",
            "data: {\"choices\":\rdata: [{\"delta\":{\"content\":\"。\"}}]}\r\r",
            "data: {\"choices\":[],\"usage\":{}}\n\ndata: [DONE]\n\n");
        for byte in frames.as_bytes() {
            stream.push(&[*byte], &send).unwrap();
        }
        assert!(stream.done);
        assert_eq!(stream.finish(&send).unwrap(), "你好🌙。");
        assert_eq!(
            *events.lock().unwrap(),
            [json!("thinking"), json!({"delta":"你好🌙"}), json!({"delta":"。"})]
        );
    }
    #[test]
    fn router_comments_and_reasoning_never_enter_the_answer() {
        let events = Arc::new(Mutex::new(vec![]));
        let captured = events.clone();
        let send: Notify = Arc::new(move |v| captured.lock().unwrap().push(v));
        let mut d = Decoder::default();
        d.push(concat!(
            ": OPENROUTER PROCESSING\n\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning\":\"private\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"answer\"}}]}\n\n",
            "data: [DONE]\n\n"
        ).as_bytes(), &send).unwrap();
        assert_eq!(d.finish(&send).unwrap(), "answer");
        assert_eq!(*events.lock().unwrap(), [json!("thinking"), json!({"delta":"answer"})]);
    }

    #[test]
    fn only_commit_complete_successes() {
        let send: Notify = Arc::new(|_| {});
        let run = |s: &str| {
            let mut d = Decoder::default();
            d.push(s.as_bytes(), &send)?;
            d.finish(&send)
        };
        let partial = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n";
        for last in [
            "",
            "data: {bad",
            "data: {\"error\":{\"message\":\"private\"}}\n\n",
            "data: {\"choices\":[{\"finish_reason\":\"length\"}]}\n\n",
        ] {
            assert!(!run(&format!("{partial}{last}"))
                .unwrap_err()
                .contains("private"));
        }
        assert_eq!(
            run(&format!(
                "{partial}data: {{\"choices\":[{{\"finish_reason\":\"stop\"}}]}}"
            ))
            .unwrap(),
            "a"
        );
        assert_eq!(
            run("{\n\"choices\":[{\"message\":{\"content\":\"b\"}}]\n}").unwrap(),
            "b"
        );
    }
}
