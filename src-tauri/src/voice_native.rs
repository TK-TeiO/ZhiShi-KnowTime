//! Isolated Windows x64 worker. Only the fixed, verified v0.6.0 C ABI is loaded.
//! No pointers escape the worker. A driver failure closes the pipe, not the UI.
use super::install::packs::{verified, ENGINE};
use crate::R;
use base64::Engine;
use serde_json::{json, Value};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    io::{BufRead, Write},
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows::{
    core::{Interface, HSTRING, PCSTR},
    Win32::{Graphics::Dxgi::*, System::LibraryLoader::*},
};
type Ptr = *mut c_void;
const MB: u64 = 1024 * 1024;
const BAD: &str = "本机识别运行库不可用";
#[repr(C)]
struct Load {
    size: u64,
    backend: i32,
    device: Ptr,
    no_mmap: bool,
    metadata: bool,
}
#[repr(C)]
struct Session {
    size: u64,
    threads: i32,
    kv: i32,
    ctx: i32,
}
#[repr(C)]
struct Run {
    size: u64,
    task: i32,
    ts: i32,
    pnc: i32,
    itn: i32,
    diarize: i32,
    lang: *const c_char,
    target: *const c_char,
    special: bool,
    family: Ptr,
    drafts: i32,
    vocab: *const *const c_char,
    n: i32,
    prompt: *const c_char,
    prefix: *const c_char,
    style: i32,
}
#[repr(C)]
struct Info {
    size: u64,
    name: *const c_char,
    desc: Ptr,
    kind: *const c_char,
    id: Ptr,
    total: u64,
    free: u64,
    ty: i32,
    uuid: Ptr,
}

macro_rules! symbol {
    ($module:expr, $name:literal,$sig:ty) => {{
        let addr = GetProcAddress($module, PCSTR(concat!($name, "\0").as_ptr())).ok_or(BAD)?;
        std::mem::transmute::<unsafe extern "system" fn() -> isize, $sig>(addr)
    }};
}
fn status(i: i32) -> R<()> {
    if i == 0 {
        Ok(())
    } else {
        Err(format!("本机识别错误 {i}"))
    }
}
type GetInfo = unsafe extern "C" fn(Ptr, *mut Info) -> i32;
unsafe fn info(dev: Ptr, get: GetInfo) -> Option<Info> {
    let mut i: Info = std::mem::zeroed();
    i.size = size_of::<Info>() as u64;
    (get(dev, &mut i) == 0).then_some(i)
}
fn room(id: &str, free: u64) -> bool {
    free >= if id == "q5" { 2688 * MB } else { 1792 * MB }
}

// On WDDM the Vulkan heap budget can stay high while another app owns
// most dedicated memory. Consult NVML as well on NVIDIA, fail closed.
#[derive(Clone, Copy)]
struct Nv {
    handle: usize,
    query: unsafe extern "C" fn(Ptr, *mut [u64; 3]) -> i32,
}
impl Nv {
    unsafe fn open() -> R<Self> {
        let dll = LoadLibraryExW(
            windows::core::w!("nvml.dll"),
            None,
            LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
        .map_err(|_| BAD)?;
        status(symbol!(dll, "nvmlInit_v2", unsafe extern "C" fn() -> i32)())?;
        let mut handle = null_mut();
        status(symbol!(
            dll,
            "nvmlDeviceGetHandleByIndex_v2",
            unsafe extern "C" fn(u32, *mut Ptr) -> i32
        )(0, &mut handle))?;
        let query = symbol!(
            dll,
            "nvmlDeviceGetMemoryInfo",
            unsafe extern "C" fn(Ptr, *mut [u64; 3]) -> i32
        );
        Ok(Self {
            handle: handle as usize,
            query,
        })
    }
    fn free(self) -> u64 {
        let mut values = [0; 3];
        if unsafe { (self.query)(self.handle as Ptr, &mut values) } == 0 {
            values[1]
        } else {
            0
        }
    }
}
static PEAK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

// DXGI reports this process's allocations. Keep a safety margin below 4 GiB.
// Also yield when the game exhausts headroom, even if no utterance is pending.
fn watch(dev: usize, get: GetInfo, nv: Option<Nv>) {
    std::thread::spawn(move || unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            std::process::exit(72)
        };
        let adapters: Vec<IDXGIAdapter3> = (0..16)
            .map_while(|i| factory.EnumAdapters1(i).ok())
            .filter_map(|a| a.cast().ok())
            .collect();
        let mut shortage = 0;
        loop {
            let mut usage = 0;
            let mut checked = false;
            for a in &adapters {
                let mut m = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
                if a.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut m)
                    .is_ok()
                {
                    usage += m.CurrentUsage;
                    checked = true;
                }
            }
            PEAK.fetch_max(usage, std::sync::atomic::Ordering::Relaxed);
            if !checked || usage >= 3584 * MB {
                std::process::exit(72)
            }
            if info(dev as Ptr, get).is_some_and(|i| i.free >= 512 * MB)
                && nv.is_none_or(|n| n.free() >= 512 * MB)
            {
                shortage = 0
            } else {
                shortage += 1;
            }
            if shortage >= 6 {
                std::process::exit(72)
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
}
pub fn worker() -> R<()> {
    let id = std::env::args().nth(2).ok_or(BAD)?;
    let cpu = std::env::args().nth(3).as_deref() == Some("cpu");
    let root = super::models()?;
    let file = verified(&root, &id)?;
    let dir = root.join(ENGINE);
    let model = CString::new(file.to_str().ok_or(BAD)?).map_err(|_| BAD)?;
    let folder = CString::new(dir.to_str().ok_or(BAD)?).map_err(|_| BAD)?;
    // SAFETY: pinned archive, checked DLL digests and C struct sizes, UTF-8
    // strings and buffers remain live through every synchronous native call.
    unsafe {
        SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS)
            .map_err(|_| BAD)?;
        if AddDllDirectory(&HSTRING::from(dir.as_path())).is_null() {
            return Err(BAD.into());
        }
        let lib = LoadLibraryExW(
            &HSTRING::from(dir.join("transcribe.dll").as_path()),
            None,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
        .map_err(|_| BAD)?;
        let abi = symbol!(
            lib,
            "transcribe_abi_struct_size",
            unsafe extern "C" fn(i32) -> usize
        );
        if abi(0) != size_of::<Load>()
            || abi(1) != size_of::<Session>()
            || abi(2) != size_of::<Run>()
            || abi(13) != size_of::<Info>()
        {
            return Err(BAD.into());
        }
        status(symbol!(
            lib,
            "transcribe_init_backends",
            unsafe extern "C" fn(*const c_char) -> i32
        )(folder.as_ptr()))?;
        let mut load: Load = std::mem::zeroed();
        symbol!(
            lib,
            "transcribe_model_load_params_init",
            unsafe extern "C" fn(*mut Load)
        )(&mut load);
        load.backend = 1;
        if !cpu {
            let count = symbol!(
                lib,
                "transcribe_device_count",
                unsafe extern "C" fn() -> i32
            )();
            let get = symbol!(
                lib,
                "transcribe_device_get",
                unsafe extern "C" fn(i32) -> Ptr
            );
            let details = symbol!(lib, "transcribe_device_get_info", GetInfo);
            for i in 0..count {
                let dev = get(i);
                let Some(d) = info(dev, details) else {
                    continue;
                };
                if d.ty != 1 || d.kind.is_null() || CStr::from_ptr(d.kind).to_bytes() != b"vulkan" {
                    continue;
                }
                let nvidia = !d.desc.is_null()
                    && CStr::from_ptr(d.desc.cast())
                        .to_string_lossy()
                        .contains("NVIDIA");
                let nv = if nvidia {
                    let Ok(n) = Nv::open() else { continue };
                    Some(n)
                } else {
                    None
                };
                if room(&id, d.free.min(nv.map_or(u64::MAX, Nv::free))) {
                    load.device = dev;
                    load.backend = 3;
                    watch(dev as usize, details, nv);
                    break;
                }
            }
        }
        let mut m = null_mut();
        status(symbol!(
            lib,
            "transcribe_model_load_file",
            unsafe extern "C" fn(*const c_char, *const Load, *mut Ptr) -> i32
        )(model.as_ptr(), &load, &mut m))?;
        let mut sp: Session = std::mem::zeroed();
        symbol!(
            lib,
            "transcribe_session_params_init",
            unsafe extern "C" fn(*mut Session)
        )(&mut sp);
        sp.threads = 4;
        let mut session = null_mut();
        status(symbol!(
            lib,
            "transcribe_session_init",
            unsafe extern "C" fn(Ptr, *const Session, *mut Ptr) -> i32
        )(m, &sp, &mut session))?;
        let init = symbol!(
            lib,
            "transcribe_run_params_init",
            unsafe extern "C" fn(*mut Run)
        );
        let run = symbol!(
            lib,
            "transcribe_run",
            unsafe extern "C" fn(Ptr, *const f32, i32, *const Run) -> i32
        );
        let full = symbol!(
            lib,
            "transcribe_full_text",
            unsafe extern "C" fn(Ptr) -> *const c_char
        );
        let gpu = load.backend == 3;
        for line in std::io::stdin().lock().lines() {
            let request: Value = serde_json::from_str(&line.map_err(|_| BAD)?).map_err(|_| BAD)?;
            let mut rp: Run = std::mem::zeroed();
            init(&mut rp);
            let hot: Vec<CString> = request["terms"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|s| {
                    (2..=16).contains(&s.chars().count())
                        && s.chars().all(|c| c.is_alphanumeric() || c == ' ')
                })
                .take(12)
                .filter_map(|s| CString::new(s).ok())
                .collect();
            let words: Vec<_> = hot.iter().map(|s| s.as_ptr()).collect();
            if !words.is_empty() {
                rp.vocab = words.as_ptr();
                rp.n = words.len() as i32;
            }
            let warm = request["warm"] == true;
            let pcm = if warm {
                vec![0f32; 24000]
            } else {
                let data = request["pcm"]
                    .as_str()
                    .filter(|s| s.len() <= 720000)
                    .ok_or(BAD)?;
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .map_err(|_| BAD)?;
                if bytes.len() < 3200 || bytes.len() % 2 != 0 {
                    return Err(BAD.into());
                }
                bytes
                    .chunks_exact(2)
                    .map(|x| i16::from_le_bytes([x[0], x[1]]) as f32 / 32768.)
                    .collect()
            };
            let start = Instant::now();
            let mut text = String::new();
            if !(warm && !gpu) && !(request["preview"] == true && !gpu && id == "moss") {
                let mut code = run(session, pcm.as_ptr(), pcm.len() as i32, &rp);
                if code != 0 && rp.n > 0 {
                    rp.vocab = null();
                    rp.n = 0;
                    code = run(session, pcm.as_ptr(), pcm.len() as i32, &rp);
                }
                status(code)?;
                let raw = full(session);
                if !warm && !raw.is_null() {
                    text = CStr::from_ptr(raw).to_string_lossy().trim().to_string();
                }
            }
            let answer = json!({"text":text,"gpu":gpu,"ms":start.elapsed().as_millis(),"hints":rp.n,"vramMiB":PEAK.load(std::sync::atomic::Ordering::Relaxed)/MB});
            writeln!(std::io::stdout(), "{answer}")
                .and_then(|_| std::io::stdout().flush())
                .map_err(|_| BAD)?;
        }
        symbol!(lib, "transcribe_session_free", unsafe extern "C" fn(Ptr))(session);
        symbol!(lib, "transcribe_model_free", unsafe extern "C" fn(Ptr))(m);
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reserves_headroom() {
        assert!(!room("q5", 2200 * MB));
        assert!(room("q5", 3 * 1024 * MB));
        assert!(!room("moss", 900 * MB));
        assert!(room("moss", 2100 * MB));
    }
}
