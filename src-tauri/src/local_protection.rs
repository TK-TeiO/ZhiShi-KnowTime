use super::R;

#[cfg(windows)]
pub fn protect(bytes: &[u8], protect: bool) -> R<Vec<u8>> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    use zeroize::Zeroize;
    if bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 + 16384 {
        return Err("本机保护数据大小无效。".into());
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // DPAPI owns the output until LocalFree. No machine-wide scope or interactive UI.
    unsafe {
        if protect {
            CryptProtectData(
                &input,
                windows::core::PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        }
        .map_err(|_| "Windows 无法保护或读取此数据。")?;
        if out.pbData.is_null() {
            return Err("Windows 未返回保护数据。".into());
        }
        let view = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let value = view.to_vec();
        view.zeroize();
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
        Ok(value)
    }
}
#[cfg(not(windows))]
pub fn protect(_: &[u8], _: bool) -> R<Vec<u8>> {
    Err("加密保存仅支持 Windows 桌面版。".into())
}
