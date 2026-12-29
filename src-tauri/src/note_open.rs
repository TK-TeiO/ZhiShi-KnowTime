//! Explorer hands us paths, never a renderer-supplied filename. Keep the queue
//! in memory until the main window has mounted and asks for its next preview.
use std::{
    collections::VecDeque,
    ffi::OsString,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
};

const MAX_BYTES: u64 = 32 * 1024 * 1024;
const MAX_FILES: usize = 16;
const UNREADABLE: &str = "找不到这篇笔记或无法读取。请确认文件已保存在本机，再重新打开。";

fn is_note(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zsn"))
}

pub fn arguments(args: impl Iterator<Item = OsString>) -> Vec<PathBuf> {
    args.map(PathBuf::from)
        .filter(|p| is_note(p))
        .take(MAX_FILES + 1)
        .map(|p| std::path::absolute(&p).unwrap_or(p))
        .collect()
}

fn local_file(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        {
            return false;
        }
        if path
            .components()
            .any(|p| matches!(p, Component::Normal(s) if s.to_string_lossy().contains(':')))
        {
            return false;
        }
    }
    path.is_absolute() && is_note(path)
}

fn read_note(path: &Path) -> Result<Vec<u8>, &'static str> {
    const TOO_LARGE: &str = "单篇知时笔记文件最大为 32 MB。";
    if !local_file(path) {
        return Err("请把 .zsn 文件保存到本机后打开。");
    }
    let file = File::open(path).map_err(|_| UNREADABLE)?;
    let meta = file.metadata().map_err(|_| UNREADABLE)?;
    if !meta.is_file() {
        return Err(UNREADABLE);
    }
    if meta.len() > MAX_BYTES {
        return Err(TOO_LARGE);
    }
    let mut data = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(|_| UNREADABLE)?;
    match data.len() as u64 {
        0 => Err("文件为空，请重新导出这篇笔记。"),
        n if n > MAX_BYTES => Err(TOO_LARGE),
        _ => Ok(data),
    }
}

pub struct Inbox(Mutex<VecDeque<PathBuf>>);

impl Inbox {
    pub fn new(paths: Vec<PathBuf>) -> Self {
        Self(Mutex::new(paths.into()))
    }

    #[cfg(windows)]
    fn enqueue(&self, paths: Vec<PathBuf>) -> bool {
        let Ok(mut queue) = self.0.lock() else {
            return false;
        };
        if queue.len() + paths.len() > MAX_FILES || paths.iter().any(|p| !is_note(p)) {
            return false;
        }
        queue.extend(paths);
        true
    }

    fn pop(&self) -> Result<Option<PathBuf>, &'static str> {
        let mut queue = self.0.lock().map_err(|_| UNREADABLE)?;
        if queue.len() > MAX_FILES {
            queue.clear();
            return Err("一次最多打开 16 篇笔记，请分批选择文件。");
        }
        Ok(queue.pop_front())
    }
}

#[tauri::command]
pub async fn next_note_file(
    window: tauri::WebviewWindow,
    inbox: tauri::State<'_, Inbox>,
) -> Result<tauri::ipc::Response, &'static str> {
    if window.label() != "main" {
        return Err("请在知时主窗口打开笔记。");
    }
    let Some(path) = inbox.pop()? else {
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || read_note(&path))
        .await
        .map_err(|_| UNREADABLE)??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(windows)]
pub mod windows_ipc {
    use super::{Inbox, PathBuf};
    use std::{
        env,
        ffi::OsString,
        hash::{DefaultHasher, Hash, Hasher},
        io,
        os::windows::{ffi::OsStringExt, io::AsRawHandle},
        time::Duration,
    };
    use tauri::{Emitter, Manager};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
        time::{sleep, timeout},
    };
    use windows::{
        core::{w, PWSTR},
        Win32::{
            Foundation::{CloseHandle, HANDLE},
            System::{
                Pipes::{GetNamedPipeClientProcessId, GetNamedPipeServerProcessId},
                RemoteDesktop::ProcessIdToSessionId,
                Threading::{
                    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                    PROCESS_QUERY_LIMITED_INFORMATION,
                },
            },
            UI::WindowsAndMessaging::{AllowSetForegroundWindow, MessageBoxW, MB_ICONWARNING},
        },
    };

    const MAX_MESSAGE: usize = 256 * 1024;
    const WAIT: Duration = Duration::from_secs(4);

    // A portable copy, the UI test runner and another Windows session must
    // never deliver a note to one another, even during concurrent startup.
    pub(super) fn instance(exe: &std::path::Path) -> String {
        let mut h = DefaultHasher::new();
        exe.to_string_lossy().to_lowercase().hash(&mut h);
        let mut session = 0;
        unsafe {
            let _ = ProcessIdToSessionId(std::process::id(), &mut session);
        }
        format!(r"\\.\pipe\ZhishiNotes-{}-{:016x}", session, h.finish())
    }

    fn peer(pipe: &impl AsRawHandle, server: bool) -> io::Result<u32> {
        let mut pid = 0;
        let handle = HANDLE(pipe.as_raw_handle());
        let mut buf = vec![0u16; 32768];
        let mut len = buf.len() as u32;
        // SAFETY: the borrowed pipe remains live and the OS writes at most
        // len characters into buf. Release the process handle on both paths.
        unsafe {
            if server {
                GetNamedPipeServerProcessId(handle, &mut pid)?;
            } else {
                GetNamedPipeClientProcessId(handle, &mut pid)?;
            }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?;
            let query = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            );
            let _ = CloseHandle(process);
            query?;
        }
        let exe = OsString::from_wide(&buf[..len as usize]);
        if exe.to_string_lossy().to_lowercase()
            != env::current_exe()?.to_string_lossy().to_lowercase()
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(pid)
    }

    async fn connect(paths: &[PathBuf]) -> io::Result<Option<NamedPipeServer>> {
        let name = instance(&env::current_exe()?);
        let mut client = loop {
            match ServerOptions::new()
                .first_pipe_instance(true)
                .reject_remote_clients(true)
                .create(&name)
            {
                Ok(server) => return Ok(Some(server)),
                Err(e) if matches!(e.raw_os_error(), Some(5 | 231)) => {}
                Err(e) => return Err(e),
            }
            match ClientOptions::new().open(&name) {
                Ok(pipe) => break pipe,
                Err(e) if matches!(e.raw_os_error(), Some(2 | 231)) => {
                    sleep(Duration::from_millis(50)).await
                }
                Err(e) => return Err(e),
            }
        };
        let pid = peer(&client, true)?;
        let msg = serde_json::to_vec(paths)?;
        if msg.len() > MAX_MESSAGE {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        unsafe {
            let _ = AllowSetForegroundWindow(pid);
        }
        client.write_u32_le(msg.len() as u32).await?;
        client.write_all(&msg).await?;
        if client.read_u8().await? != 1 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        // Let the server disconnect only after the acknowledgement was read.
        client.write_u8(1).await?;
        Ok(None)
    }

    pub fn claim(paths: &[PathBuf]) -> Option<NamedPipeServer> {
        match tauri::async_runtime::block_on(async { timeout(WAIT, connect(paths)).await }) {
            Ok(Ok(receiver)) => receiver,
            _ => {
                unsafe {
                    MessageBoxW(None, w!("未能连接到知时窗口。请在已打开的知时里选择「知识笔记 → 导入」，一次最多打开 16 篇。"), w!("知时"), MB_ICONWARNING);
                }
                None
            }
        }
    }

    async fn deliver(
        pipe: &mut NamedPipeServer,
        app: &tauri::AppHandle,
        hidden: bool,
    ) -> io::Result<()> {
        peer(pipe, false)?;
        let len = pipe.read_u32_le().await? as usize;
        if len > MAX_MESSAGE {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut bytes = vec![0; len];
        pipe.read_exact(&mut bytes).await?;
        let paths: Vec<PathBuf> = serde_json::from_slice(&bytes)?;
        if !app.state::<Inbox>().enqueue(paths) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        if let Some(main) = app.get_webview_window("main") {
            if !hidden {
                let _ = main.unminimize();
                let _ = main.show();
                let _ = main.set_focus();
            }
            let _ = main.emit("note-file-available", ());
        }
        pipe.write_u8(1).await?;
        let _ = pipe.read_u8().await;
        Ok(())
    }

    pub fn listen(mut pipe: NamedPipeServer, app: tauri::AppHandle, hidden: bool) {
        tauri::async_runtime::spawn(async move {
            while pipe.connect().await.is_ok() {
                let _ = timeout(WAIT, deliver(&mut pipe, &app, hidden)).await;
                let _ = pipe.disconnect();
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_note_arguments_in_input_order() {
        let args = [
            "--test-window",
            "示例 笔记.ZSN",
            "图片.png",
            "演示.zsn.tmp",
            "第二篇.zsn",
        ];
        let inbox = Inbox::new(arguments(args.into_iter().map(OsString::from)));
        assert!(inbox.pop().unwrap().unwrap().ends_with("示例 笔记.ZSN"));
        assert!(inbox.pop().unwrap().unwrap().ends_with("第二篇.zsn"));
        assert!(inbox.pop().unwrap().is_none());
        assert!(Inbox::new(vec![PathBuf::from("n.zsn"); MAX_FILES + 1])
            .pop()
            .is_err());
    }

    #[test]
    fn preview_is_read_only_and_bounded() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("示例 笔记.zsn");
        let other = root.path().join("other.txt");
        std::fs::write(&other, "example").unwrap();
        assert!(read_note(&other).is_err());
        assert_eq!(read_note(&path).unwrap_err(), UNREADABLE);
        std::fs::write(&path, b"{}").unwrap();
        assert_eq!(read_note(&path).unwrap(), b"{}");
        assert_eq!(std::fs::read(&path).unwrap(), b"{}");
        let file = File::create(&path).unwrap();
        assert!(read_note(&path).is_err());
        file.set_len(MAX_BYTES + 1).unwrap();
        assert!(read_note(&path).unwrap_err().contains("32 MB"));
    }

    #[cfg(windows)]
    #[test]
    fn nonlocal_and_device_names_are_not_files() {
        for p in [
            r"\\server\share\test.zsn",
            r"\\?\UNC\server\share\test.zsn",
            r"\\.\pipe\demo.zsn",
            r"C:\file.txt:other.zsn",
            "https://example.org/test.zsn",
        ] {
            assert!(!local_file(Path::new(p)));
        }
        assert!(local_file(Path::new(r"F:\学习\中文 示例.ZSN")));
        assert_ne!(
            windows_ipc::instance(Path::new(r"F:\a\知时.exe")),
            windows_ipc::instance(Path::new(r"F:\b\知时.exe"))
        );
    }
}
