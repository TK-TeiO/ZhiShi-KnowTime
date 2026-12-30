//! Local, demand-loaded Qwen TTS. The private stdio pipe has no listening port.
use crate::R;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use tauri::ipc::{Channel, Response};

static ACTIVE: AtomicU64 = AtomicU64::new(0);
fn main_window(window: &tauri::WebviewWindow) -> R<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在知时主窗口使用千问朗读。".into())
    }
}

#[tauri::command]
pub async fn tts_pack(window: tauri::WebviewWindow, action: String) -> R<Value> {
    main_window(&window)?;
    #[cfg(windows)]
    {
        use crate::qwen_setup as setup;
        match action.as_str() {
            "start" => setup::start()?,
            "status" => {}
            "cancel" => setup::cancel(),
            "unload" => session::unload()?,
            _ => return Err("不支持的朗读包操作。".into()),
        }
        let mut value = setup::status();
        value["loaded"] = json!(session::loaded());
        value["loading"] = json!(session::loading());
        value["reservedMiB"] = json!(session::reserved_mib());
        Ok(value)
    }
    #[cfg(not(windows))]
    Err("当前千问加速包只支持 Windows x64。".into())
}

fn request(text: &str, voice: &str) -> R<Vec<u8>> {
    let text = text.trim();
    if text.is_empty()
        || text.chars().count() > 480
        || text.chars().any(|c| c.is_control() && !c.is_whitespace())
    {
        return Err("请选取 1 到 480 个字进行朗读。".into());
    }
    if !matches!(
        voice,
        "serena"
            | "vivian"
            | "uncle_fu"
            | "ryan"
            | "aiden"
            | "ono_anna"
            | "sohee"
            | "eric"
            | "dylan"
    ) {
        return Err("请重新选择千问音色。".into());
    }
    let language = if text.chars().any(
        |c| matches!(c,'\u{3400}'..='\u{9fff}'|'\u{3040}'..='\u{30ff}'|'\u{ac00}'..='\u{d7af}'),
    ) {
        "Auto"
    } else {
        "English"
    };
    let mut line = json!({"text":text,"voice":voice,"language":language})
        .to_string()
        .into_bytes();
    line.push(b'\n');
    Ok(line)
}

#[tauri::command]
pub async fn read_qwen(
    window: tauri::WebviewWindow,
    text: String,
    voice: String,
    progress: Channel<Value>,
) -> R<Response> {
    main_window(&window)?;
    #[cfg(windows)]
    {
        let data = request(&text, &voice)?;
        session::read(data, progress).await.map(Response::new)
    }
    #[cfg(not(windows))]
    Err("当前千问加速包只支持 Windows x64。".into())
}

fn stop(active: &AtomicU64, id: u32) {
    let _ = active.compare_exchange(u64::from(id) + 1, 0, SeqCst, SeqCst);
}
#[tauri::command]
pub fn stop_qwen(window: tauri::WebviewWindow, id: u32) -> R<()> {
    main_window(&window)?;
    stop(&ACTIVE, id);
    Ok(())
}
pub fn shutdown() {
    ACTIVE.store(0, SeqCst);
    #[cfg(windows)]
    let _ = session::unload();
}

// 24 kHz mono, signed 16-bit little-endian. Only the webview retains completed clips.
fn wav(mut pcm: Vec<u8>) -> Vec<u8> {
    let n = pcm.len() as u32;
    let mut output = Vec::with_capacity(44 + pcm.len());
    output.extend_from_slice(b"RIFF");
    output.extend_from_slice(&(n + 36).to_le_bytes());
    output.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    output.extend_from_slice(&24000u32.to_le_bytes());
    output.extend_from_slice(&48000u32.to_le_bytes());
    output.extend_from_slice(b"\x02\0\x10\0data");
    output.extend_from_slice(&n.to_le_bytes());
    output.append(&mut pcm);
    output
}

#[cfg(windows)]
mod session {
    use super::*;
    use crate::qwen_setup;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{fs, path::Path, process::Stdio, sync::atomic::AtomicBool, time::Duration};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        process::{Child, ChildStdin, ChildStdout, Command},
        sync::Mutex,
        time::{sleep, timeout, Instant},
    };
    const COLD: &str = "千问启动失败。请检查显卡驱动、剩余显存和本地朗读包后重试。";
    const LOST: &str = "千问朗读中断，点朗读可重新启动。";
    const STOP: &str = "已停止朗读。";
    const IDLE: Duration = Duration::from_secs(300);
    static SESSION: Mutex<Option<Worker>> = Mutex::const_new(None);
    static LOADING: AtomicBool = AtomicBool::new(false);
    static LOADED: AtomicBool = AtomicBool::new(false);
    static RESERVED_MIB: AtomicU64 = AtomicU64::new(0);
    pub fn reserved_mib() -> u64 {
        RESERVED_MIB.load(SeqCst)
    }
    // The ready and end-of-utterance frames carry one extra u32. Never
    // attribute other applications' GPU usage to our worker.
    async fn read_reservation(pipe: &mut ChildStdout) -> R<()> {
        let memory = timeout(Duration::from_secs(5), pipe.read_u32_le())
            .await
            .map_err(|_| LOST)?
            .map_err(|_| LOST)?;
        RESERVED_MIB.store(u64::from(memory), SeqCst);
        Ok(())
    }
    static GENERATION: AtomicU64 = AtomicU64::new(0);
    struct Worker {
        child: Child,
        input: ChildStdin,
        output: ChildStdout,
        _scripts: tempfile::TempDir,
        last: Instant,
    }
    impl Drop for Worker {
        fn drop(&mut self) {
            let _ = self.child.start_kill();
            RESERVED_MIB.store(0, SeqCst);
            LOADED.store(false, SeqCst);
        }
    }
    pub fn loading() -> bool {
        LOADING.load(SeqCst)
    }
    pub fn loaded() -> bool {
        if let Ok(mut session) = SESSION.try_lock() {
            if session
                .as_mut()
                .is_some_and(|w| !matches!(w.child.try_wait(), Ok(None)))
            {
                session.take();
            }
        }
        LOADED.load(SeqCst)
    }
    pub fn unload() -> R<()> {
        let mut worker = SESSION
            .try_lock()
            .map_err(|_| "正在启动或朗读，请稍后再释放显存。")?;
        worker.take();
        Ok(())
    }
    fn idle_timer() {
        let generation = GENERATION.fetch_add(1, SeqCst) + 1;
        tauri::async_runtime::spawn(async move {
            let mut delay = IDLE;
            loop {
                sleep(delay).await;
                let mut session = SESSION.lock().await;
                if generation != GENERATION.load(SeqCst) {
                    return;
                }
                let Some(worker) = session.as_ref() else {
                    return;
                };
                delay = IDLE.saturating_sub(worker.last.elapsed());
                if delay.is_zero() {
                    session.take();
                    return;
                }
            }
        });
    }
    fn problem(code: u32) -> String {
        match code {
            2 => "千问加速需要受支持的 NVIDIA 显卡及兼容驱动。",
            3 => "显存不足，请关闭占用显存的程序后重新朗读。",
            4 => COLD,
            6 => "这段内容过长，请分成短句朗读。",
            _ => LOST,
        }
        .into()
    }
    impl Worker {
        async fn launch(root: &Path) -> R<Self> {
            let dir = tempfile::Builder::new()
                .prefix("zhishi-tts-")
                .tempdir()
                .map_err(|_| COLD)?;
            for (name, source) in [
                ("worker.py", include_str!("qwen/worker.py")),
                ("engine.py", include_str!("qwen/engine.py")),
                ("gpu.py", include_str!("qwen/gpu.py")),
                ("ops.cu", include_str!("qwen/ops.cu")),
            ] {
                fs::write(dir.path().join(name), source).map_err(|_| COLD)?;
            }
            let runtime = root.join("runtime");
            let mut cmd = Command::new(runtime.join("python.exe"));
            cmd.current_dir(&runtime)
                .env_clear()
                .args(["-I", "-B", "-u", "-X", "utf8"])
                .arg(dir.path().join("worker.py"))
                .arg(dir.path())
                .arg(root.join("model"));
            for name in [
                "SystemRoot",
                "WINDIR",
                "TEMP",
                "TMP",
                "SystemDrive",
                "USERPROFILE",
                "LOCALAPPDATA",
            ] {
                if let Some(value) = std::env::var_os(name) {
                    cmd.env(name, value);
                }
            }
            let system = std::env::var_os("SystemRoot").ok_or(COLD)?;
            let mut child = cmd
                .env("PATH", Path::new(&system).join("System32"))
                .env("HF_HOME", dir.path())
                .env("HF_HUB_OFFLINE", "1")
                .env("TRANSFORMERS_OFFLINE", "1")
                .env("HF_HUB_DISABLE_TELEMETRY", "1")
                .env("TOKENIZERS_PARALLELISM", "false")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .creation_flags(0x08000000)
                .kill_on_drop(true)
                .spawn()
                .map_err(|_| COLD)?;
            let input = child.stdin.take().ok_or(COLD)?;
            let mut output = child.stdout.take().ok_or(COLD)?;
            let ready = timeout(Duration::from_secs(240), output.read_u32_le())
                .await
                .map_err(|_| "千问启动超时，请稍后重试。")?
                .map_err(|_| COLD)?;
            if ready != 1 {
                return Err(problem(ready));
            }
            read_reservation(&mut output).await?;
            Ok(Self {
                child,
                input,
                output,
                _scripts: dir,
                last: Instant::now(),
            })
        }
        async fn speak(&mut self, data: &[u8], id: u64, progress: &Channel<Value>) -> R<Vec<u8>> {
            self.input.write_all(data).await.map_err(|_| LOST)?;
            let mut pcm = Vec::new();
            loop {
                let size = timeout(Duration::from_secs(60), self.output.read_u32_le())
                    .await
                    .map_err(|_| LOST)?
                    .map_err(|_| LOST)?;
                if size == 0 {
                    read_reservation(&mut self.output).await?;
                    if ACTIVE.load(SeqCst) != id {
                        return Err(STOP.into());
                    }
                    if pcm.is_empty() {
                        return Err(LOST.into());
                    }
                    return Ok(wav(pcm));
                }
                if size < 10 {
                    return Err(problem(size));
                }
                if size > 30720 || size % 3840 != 0 || pcm.len() > 12 * 1024 * 1024 {
                    return Err(LOST.into());
                }
                let at = pcm.len();
                pcm.resize(at + size as usize, 0);
                timeout(
                    Duration::from_secs(10),
                    self.output.read_exact(&mut pcm[at..]),
                )
                .await
                .map_err(|_| LOST)?
                .map_err(|_| LOST)?;
                let play = ACTIVE.load(SeqCst) == id
                    && progress
                        .send(json!({"offset":at,"pcm":STANDARD.encode(&pcm[at..])}))
                        .is_ok();
                if !play {
                    let _ = ACTIVE.compare_exchange(id, 0, SeqCst, SeqCst);
                }
                self.input
                    .write_all(if play { b"+" } else { b"-" })
                    .await
                    .map_err(|_| LOST)?;
            }
        }
    }
    pub async fn read(data: Vec<u8>, progress: Channel<Value>) -> R<Vec<u8>> {
        let root = qwen_setup::root()?;
        if !qwen_setup::ready(&root) {
            return Err("请先在「AI 服务中心 → 本地模型」安装千问朗读包。".into());
        }
        let id = u64::from(progress.id()) + 1;
        ACTIVE.store(id, SeqCst);
        if !LOADED.load(SeqCst) {
            let _ = progress.send(json!({"stage":"正在启动本机千问，首次加载需要一些时间…"}));
        }
        let mut session = SESSION.lock().await;
        if ACTIVE.load(SeqCst) != id {
            return Err(STOP.into());
        }
        if session
            .as_mut()
            .is_some_and(|w| !matches!(w.child.try_wait(), Ok(None)))
        {
            session.take();
        }
        if session.is_none() {
            LOADING.store(true, SeqCst);
            let ready = Worker::launch(&root).await;
            LOADING.store(false, SeqCst);
            *session = Some(ready?);
            LOADED.store(true, SeqCst);
            idle_timer();
        }
        if ACTIVE.load(SeqCst) != id {
            return Err(STOP.into());
        }
        let _ = progress.send(json!({"stage":"千问正在本机生成读音…"}));
        let worker = session.as_mut().unwrap();
        let result = worker.speak(&data, id, &progress).await;
        worker.last = Instant::now();
        if matches!(&result,Err(message) if message!=STOP) {
            session.take();
        }
        let _ = ACTIVE.compare_exchange(id, 0, SeqCst, SeqCst);
        result
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_requests_are_single_frames() {
        let line = request("Hello\n今天", "serena").unwrap();
        assert_eq!(line.iter().filter(|b| **b == 10).count(), 1);
        let value: Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(
            value,
            json!({"text":"Hello\n今天","voice":"serena","language":"Auto"})
        );
        assert!(request("", "aiden").is_err());
        assert!(request(&"a".repeat(481), "aiden").is_err());
        assert!(request("word", "unlisted").is_err());
    }
    #[test]
    fn stopping_an_old_word_does_not_cancel_the_next() {
        let live = AtomicU64::new(8);
        stop(&live, 4);
        assert_eq!(live.load(SeqCst), 8);
        stop(&live, 7);
        assert_eq!(live.load(SeqCst), 0);
        let clip = wav(vec![1, 2, 3, 4]);
        assert_eq!(&clip[40..], &[4, 0, 0, 0, 1, 2, 3, 4]);
        assert_eq!(&clip[24..28], &24000u32.to_le_bytes());
    }
}
