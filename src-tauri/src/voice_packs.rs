//! Optional local models. Existing sherpa files and settings remain independent.
use super::*;
use crate::voice::files::LIBS;
use std::path::PathBuf;

pub const ENGINE: &str = "transcribe-0.6.0";
pub const QWEN: &str = "Qwen3-ASR-1.7B-Q5_K_M.gguf";
pub const MOSS: &str = "MOSS-Transcribe-Diarize-Q5_K_M.gguf";

const ENGINE_TGZ:Package=Package{title:"Vulkan / CPU 运行库",url:"https://github.com/handy-computer/transcribe.cpp/releases/download/v0.6.0/transcribe-native-0.6.0-windows-x86_64-cpu-vulkan.tar.gz",sha:"d30604227513b5b6545544940806379b5d4e2349efd47265d4db6611cdab453f",size:18044508,directory:ENGINE,files:&[]};
const Q:Package=Package{title:"千问 1.7B Q5",url:"https://huggingface.co/handy-computer/Qwen3-ASR-1.7B-gguf/resolve/0e0a596e3959c3f3f2ab7d443a5b6f0f4a4bba6f/Qwen3-ASR-1.7B-Q5_K_M.gguf",sha:"034c557fe92ff8fcd9a9c041cbdaad347be0a86a58d3a348f63cf3f0180879d0",size:1517290464,directory:QWEN,files:&[]};
const M:Package=Package{title:"MOSS 0.9B Q5",url:"https://huggingface.co/handy-computer/MOSS-Transcribe-Diarize-gguf/resolve/5780e665a3eb60694e0402ed25b6775ee587681b/MOSS-Transcribe-Diarize-Q5_K_M.gguf",sha:"1f492eaf6ab449dfa44726b072bef0268f2c0b71055576ef53c2f91bd9d47df2",size:700314304,directory:MOSS,files:&[]};

fn package(id: &str) -> R<&'static Package> {
    match id {
        "q5" => Ok(&Q),
        "moss" => Ok(&M),
        _ => Err("未知的本机听写模型".into()),
    }
}
pub fn ready(root: &Path, id: &str) -> bool {
    if id == "small" {
        return available(root);
    }
    let Ok(p) = package(id) else { return false };
    root.join(p.directory)
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() == p.size)
        && LIBS
            .iter()
            .all(|(name, _)| root.join(ENGINE).join(name).is_file())
}
fn verify_lib(dir: &Path) -> R<()> {
    check_dir(dir)?;
    for item in fs::read_dir(dir).map_err(|_| DAMAGED)? {
        let path = item.map_err(|_| DAMAGED)?.path();
        if path.file_name().and_then(|n| n.to_str()) == Some("licenses") {
            check_dir(&path)?;
            continue;
        }
        if path.ends_with("contract.json") && path.is_file() {
            continue;
        }
        if !LIBS.iter().any(|(name, _)| path.ends_with(name)) {
            return Err(DAMAGED.into());
        }
    }
    for (name, expected) in LIBS {
        let path = dir.join(name);
        if !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0 && m.len() < 50_000_000)
        {
            return Err(DAMAGED.into());
        }
        if super::super::hex(&Sha256::digest(fs::read(path).map_err(|_| DAMAGED)?)) != *expected {
            return Err(DAMAGED.into());
        }
    }
    Ok(())
}
pub fn verified(root: &Path, id: &str) -> R<PathBuf> {
    check_dir(root)?;
    verify_lib(&root.join(ENGINE))?;
    let p = package(id)?;
    let path = root.join(p.directory);
    if !path
        .symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0 && m.len() == p.size)
    {
        return Err(DAMAGED.into());
    }
    let mut hash = Sha256::new();
    let mut file = File::open(&path).map_err(|_| DISK)?;
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let n = file.read(&mut buffer).map_err(|_| DAMAGED)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    if super::super::hex(&hash.finalize()) != p.sha {
        return Err(DAMAGED.into());
    }
    Ok(path)
}

pub fn start_optional(id: &str) -> R<()> {
    let root = super::super::models()?;
    let p = package(id)?;
    let mut state = STATE.lock().unwrap();
    if state.as_ref().is_some_and(|s| s["active"] == true) {
        return Err("已有语音包正在安装".into());
    }
    CANCEL.store(false, Ordering::Relaxed);
    *state = Some(json!({"active":true,"stage":"准备安装","bytes":0,"total":p.size,"percent":0}));
    tauri::async_runtime::spawn(async move {
        let result = install_optional(&root, p).await;
        *STATE.lock().unwrap() = result.err().map(|msg| json!({"active":false,"error":msg}));
    });
    Ok(())
}

async fn install_optional(root: &Path, p: &'static Package) -> R<()> {
    fs::create_dir_all(root).map_err(|_| DISK)?;
    check_dir(root)?;
    let need_lib = verify_lib(&root.join(ENGINE)).is_err();
    let total = p.size + if need_lib { ENGINE_TGZ.size } else { 0 };
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(25))
        .read_timeout(Duration::from_secs(90))
        .user_agent("ZhiShi-Voice")
        .redirect(reqwest::redirect::Policy::custom(|a| {
            let host = a.url().host_str().unwrap_or_default();
            if a.previous().len() < 8
                && a.url().scheme() == "https"
                && (matches!(host, "github.com" | "huggingface.co" | "modelscope.cn")
                    || [
                        ".githubusercontent.com",
                        ".hf.co",
                        ".huggingface.co",
                        ".modelscope.cn",
                    ]
                    .iter()
                    .any(|x| host.ends_with(x)))
            {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .build()
        .map_err(|_| NETWORK)?;
    let temp = tempfile::tempdir_in(root).map_err(|_| DISK)?;
    if need_lib {
        let mut file = tempfile::tempfile_in(temp.path()).map_err(|_| DISK)?;
        download(&client, &ENGINE_TGZ, &mut file, 0, total).await?;
        let target = temp.path().join(ENGINE);
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
        tar.unpack(temp.path()).map_err(|_| DAMAGED)?;
        fs::rename(
            temp.path()
                .join("transcribe-native-windows-x86_64-cpu-vulkan"),
            &target,
        )
        .map_err(|_| DISK)?;
        verify_lib(&target)?;
    }
    let path = temp.path().join(p.directory);
    let mut file = File::options()
        .create_new(true)
        .read(true)
        .write(true)
        .open(&path)
        .map_err(|_| DISK)?;
    let result = download(&client, p, &mut file, total - p.size, total).await;
    if result.is_err() && p.directory == QWEN {
        check_cancel()?;
        file.set_len(0)
            .and_then(|_| file.rewind())
            .map_err(|_| DISK)?;
        let mirror=Package{url:"https://modelscope.cn/models/henjicc/sayit-models/resolve/master/official.transcribe-qwen3-asr-1.7b/Qwen3-ASR-1.7B-Q5_K_M.gguf",..Q};
        download(&client, &mirror, &mut file, total - p.size, total).await?;
    } else {
        result?
    }
    file.sync_all().map_err(|_| DISK)?;
    drop(file);
    check_cancel()?;
    for name in [ENGINE, p.directory] {
        let new = temp.path().join(name);
        if !new.exists() {
            continue;
        }
        let target = root.join(name);
        let old = temp.path().join(format!("old-{name}"));
        if target.exists() {
            // Never replace a user directory containing unrecognized files.
            if name == ENGINE {
                return Err(
                    "运行库已损坏，请先备份并移走语音模型目录中的 transcribe-0.6.0 后重试。".into(),
                );
            }
            if !target
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0)
            {
                return Err(DISK.into());
            }
            fs::rename(&target, &old).map_err(|_| DISK)?;
        }
        if fs::rename(new, &target).is_err() {
            if old.exists() && fs::rename(old, target).is_err() {
                let _ = temp.keep();
            }
            return Err(DISK.into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_fixed_packages_can_be_selected() {
        let t = tempfile::tempdir().unwrap();
        assert!(package("../outside").is_err());
        assert!(!ready(t.path(), "moss"));
        assert!(!ready(t.path(), "q5"));
        assert_eq!(package("q5").unwrap().size, 1517290464);
    }
    #[test]
    fn reject_unverified_runtime_files() {
        let t = tempfile::tempdir().unwrap();
        for (file, _) in LIBS {
            fs::write(t.path().join(file), b"fake").unwrap();
        }
        assert!(verify_lib(t.path()).is_err());
        fs::write(t.path().join("ggml-unexpected.dll"), b"bad").unwrap();
        assert!(verify_lib(t.path()).is_err());
    }
}
