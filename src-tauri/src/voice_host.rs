//! Serialize the mic and media track onto one isolated worker. No audio on disk.
use super::{install::packs::ready, models};
use crate::R;
use base64::Engine;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
static HOST: Mutex<Option<Worker>> = Mutex::new(None);
static STATS: Mutex<(u64, u64, u64)> = Mutex::new((0, 0, 0));
static LABEL: Mutex<&str> = Mutex::new("按需启动");
static PREF: OnceLock<Mutex<String>> = OnceLock::new();
const ERR: &str = "本机识别进程未响应，请检查模型和显卡驱动";
fn pref() -> &'static Mutex<String> {
    PREF.get_or_init(|| {
        Mutex::new(
            models()
                .ok()
                .and_then(|p| std::fs::read_to_string(p.join("recognizer.txt")).ok())
                .filter(|s| matches!(s.as_str(), "q5" | "small" | "moss"))
                .unwrap_or_else(|| "small".into()),
        )
    })
}
fn selected() -> String {
    pref().lock().unwrap().clone()
}
pub fn settings() -> Value {
    let id = selected();
    let Ok(root) = models() else {
        return Value::Null;
    };
    let (hints, ms, peak) = *STATS.lock().unwrap();
    json!({"hints":hints,"ms":ms,"peak":peak,"model":id,"q5":ready(&root,"q5"),"moss":ready(&root,"moss"),"small":ready(&root,"small"),"device":*LABEL.lock().unwrap()})
}
pub fn choose(id: String) -> R<()> {
    let root = models()?;
    if !ready(&root, &id) {
        return Err("先下载此模型".into());
    }
    let mut choice = pref().lock().unwrap();
    let mut file = tempfile::NamedTempFile::new_in(&root).map_err(|_| ERR)?;
    file.write_all(id.as_bytes()).map_err(|_| ERR)?;
    file.persist(root.join("recognizer.txt"))
        .map_err(|_| "无法保存本机听写选择")?;
    *STATS.lock().unwrap() = (0, 0, 0);
    *choice = id;
    if let Ok(mut guard) = HOST.try_lock() {
        *guard = None;
    }
    *LABEL.lock().unwrap() = "按需启动";
    Ok(())
}

struct Worker {
    id: String,
    child: Child,
    replies: mpsc::Receiver<String>,
    last: Instant,
    started: Instant,
    gpu: bool,
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Worker {
    fn open(id: &str, cpu: bool) -> R<Self> {
        let mut child = Command::new(std::env::current_exe().map_err(|_| ERR)?)
            .args(["--asr-worker", id, if cpu { "cpu" } else { "auto" }])
            .env_remove("GGML_BACKEND_PATH")
            .env_remove("GGML_VK_VISIBLE_DEVICES")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|_| ERR)?;
        let out = child.stdout.take().ok_or(ERR)?;
        let (tx, replies) = mpsc::sync_channel(1);
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            id: id.into(),
            child,
            replies,
            last: Instant::now(),
            started: Instant::now(),
            gpu: false,
        })
    }
    fn send(&mut self, args: &Value) -> R<String> {
        let input = self.child.stdin.as_mut().ok_or(ERR)?;
        writeln!(input, "{args}")
            .and_then(|_| input.flush())
            .map_err(|_| ERR)?;
        let line = self
            .replies
            .recv_timeout(Duration::from_secs(90))
            .map_err(|_| ERR)?;
        let value: Value = serde_json::from_str(&line).map_err(|_| ERR)?;
        self.last = Instant::now();
        self.gpu = value["gpu"] == true;
        *STATS.lock().unwrap() = (
            value["hints"].as_u64().unwrap_or_default(),
            value["ms"].as_u64().unwrap_or_default(),
            value["vramMiB"].as_u64().unwrap_or_default(),
        );
        *LABEL.lock().unwrap() = if self.gpu {
            "Vulkan 显卡"
        } else {
            "CPU · 4 线程"
        };
        value["text"].as_str().map(str::to_owned).ok_or(ERR.into())
    }
}
fn reaper() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| {
        thread::spawn(|| loop {
            thread::sleep(Duration::from_secs(2));
            let Ok(mut guard) = HOST.try_lock() else {
                continue;
            };
            if let Some(w) = guard.as_mut() {
                if w.last.elapsed().as_secs() >= 90
                    || w.child.try_wait().ok().flatten().is_some()
                    || w.id != selected()
                {
                    *guard = None;
                    *STATS.lock().unwrap() = (0, 0, 0);
                    *LABEL.lock().unwrap() = "按需启动";
                }
            }
        });
    });
}
fn call(id: &str, args: &Value, preview: bool) -> R<String> {
    reaper();
    let mut guard = if preview {
        match HOST.try_lock() {
            Ok(g) => g,
            Err(_) => return Ok(String::new()),
        }
    } else {
        HOST.lock().map_err(|_| ERR)?
    };
    if selected() != id {
        return Err("听写模型已变更".into());
    }
    if let Some(w) = guard.as_mut() {
        if w.id != id
            || w.child.try_wait().ok().flatten().is_some()
            || (!w.gpu && args["warm"] == true && w.started.elapsed().as_secs() >= 60)
        {
            *guard = None;
        }
    }
    for cpu in [false, true] {
        if guard.is_none() {
            *LABEL.lock().unwrap() = "正在加载";
            *guard = Some(Worker::open(id, cpu)?);
        }
        let worker = guard.as_mut().unwrap();
        if args["warm"] == true && worker.last.elapsed() < Duration::from_secs(75) && worker.gpu {
            return Ok(String::new());
        }
        if let Ok(text) = worker.send(args) {
            return if selected() == id {
                Ok(text)
            } else {
                Err("听写模型已变更".into())
            };
        }
        *guard = None;
        if preview && args["warm"] != true {
            break;
        }
    }
    *LABEL.lock().unwrap() = "加载失败";
    Err(ERR.into())
}
pub fn recognize(bytes: &[u8], terms: Vec<String>, preview: bool, warm: bool) -> R<String> {
    let id = selected();
    if id != "small" {
        let result = call(
            &id,
            &json!({"pcm":base64::engine::general_purpose::STANDARD.encode(bytes),"terms":terms,"preview":preview,"warm":warm}),
            preview || warm,
        );
        if result.is_ok() || preview || warm || id != selected() || !ready(&models()?, "small") {
            return result;
        }
        *LABEL.lock().unwrap() = "已回退千问 0.6B";
    }
    if preview || warm {
        return Ok(String::new());
    }
    super::transcribe(bytes)
}
