use tauri::ipc::{InvokeBody, Request};

const SMALL: usize = 32;
const LARGE: usize = 64;
const SMALL_BYTES: usize = SMALL * SMALL * 4;
const TOTAL_BYTES: usize = SMALL_BYTES + LARGE * LARGE * 4;

fn pixels(label: &str, body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(data) if label == "main" && data.len() == TOTAL_BYTES => Ok(data.clone()),
        _ => Err("窗口或图标尺寸不正确".into()),
    }
}

#[tauri::command]
pub fn set_brand_icon(window: tauri::WebviewWindow, request: Request<'_>) -> Result<(), String> {
    let data = pixels(window.label(), request.body())?;
    #[cfg(windows)]
    {
        let main = window.clone();
        window
            .run_on_main_thread(move || {
                if let Ok(hwnd) = main.hwnd() {
                    if win::apply(hwnd, data).is_err() {
                        eprintln!("无法创建主窗口图标");
                    }
                }
            })
            .map_err(super::err)
    }
    #[cfg(not(windows))]
    window
        .set_icon(tauri::image::Image::new(
            &data[SMALL_BYTES..],
            LARGE as u32,
            LARGE as u32,
        ))
        .map_err(super::err)
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::cell::Cell;
    use windows::{
        core::Owned,
        Win32::{
            Foundation::{HWND, LPARAM, WPARAM},
            UI::WindowsAndMessaging::{
                CreateIcon, SendMessageW, HICON, ICON_BIG, ICON_SMALL, WM_SETICON,
            },
        },
    };

    // 主窗口独占这一对句柄。只在 UI 线程创建、替换和释放，不接管框架的初始图标。
    thread_local! {
        static CURRENT: Cell<Option<[Owned<HICON>; 2]>> = const { Cell::new(None) };
    }

    fn create(side: usize, rgba: &mut [u8]) -> windows::core::Result<Owned<HICON>> {
        assert!(matches!(side, SMALL | LARGE) && rgba.len() == side * side * 4);
        let mut mask = vec![0u8; side * side / 8];
        for (i, pixel) in rgba.chunks_exact_mut(4).enumerate() {
            pixel.swap(0, 2);
            if pixel[3] == 0 {
                mask[i / 8] |= 0x80 >> (i % 8);
            }
        }
        // 两个边长均为 32 的倍数，单色掩码和 BGRA 每行已对齐。CreateIcon 复制数据。
        unsafe {
            CreateIcon(
                None,
                side as i32,
                side as i32,
                1,
                32,
                mask.as_ptr(),
                rgba.as_ptr(),
            )
            .map(|h| Owned::new(h))
        }
    }

    pub(super) fn apply(hwnd: HWND, mut data: Vec<u8>) -> windows::core::Result<()> {
        let (small, large) = data.split_at_mut(SMALL_BYTES);
        let icons = [create(SMALL, small)?, create(LARGE, large)?];
        // Tauri 的 set_icon 在 Windows 只设置小图标，大图标用于任务栏和切换窗口。
        for (kind, icon) in [ICON_SMALL, ICON_BIG].into_iter().zip(&icons) {
            // SendMessageW 同步完成后才能释放上一对图标。
            unsafe {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(kind as usize)),
                    Some(LPARAM(icon.0 as isize)),
                );
            }
        }
        CURRENT.with(|current| current.set(Some(icons)));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_main_can_submit_two_fixed_size_images() {
        let valid = InvokeBody::Raw(vec![0; TOTAL_BYTES]);
        assert!(pixels("main", &valid).is_ok());
        assert!(pixels("pet", &valid).is_err());
        assert!(pixels("main", &InvokeBody::Raw(vec![0; TOTAL_BYTES - 1])).is_err());
        assert!(pixels("main", &InvokeBody::Raw(vec![0; TOTAL_BYTES + 1])).is_err());
        assert!(pixels("main", &InvokeBody::Json(serde_json::Value::Null)).is_err());
    }
}
