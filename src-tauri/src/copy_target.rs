//! Shared staging for a restored journal and a full shelf migration.
use crate::{err, R};
use std::path::{Path, PathBuf};
use std::io::{Error, ErrorKind};

const MIB: u64 = 1024 * 1024;
const COLLISION: &str = "已有同名副本，请另选空文件夹。";

pub struct Estimate {
    pub count: u64,
    pub files: u64,
    pub required: u64,
}

pub fn estimate(exe: &Path, journal: u64, shelf: bool) -> R<Estimate> {
    let (count, files, db) = if shelf { crate::textbooks::shelf_size()? } else { (0, 0, 0) };
    let program = exe.metadata().map_err(err)?.len();
    // VACUUM and its rollback journal run before the books and executable are copied.
    let peak = (db.saturating_mul(3)).max(db.saturating_add(files).saturating_add(program));
    let required = peak.saturating_add(journal).saturating_add(journal / 50)
        .saturating_add(4 * MIB).saturating_add(count.saturating_mul(4096));
    Ok(Estimate { count, files, required })
}

fn check_space(available: u64, required: u64) -> R<()> {
    if available < required {
        return Err(format!("目标位置空间不足，预计需要 {} MiB，目前可用 {} MiB。请释放空间或另选文件夹。",
            required.div_ceil(MIB), available / MIB));
    }
    Ok(())
}

fn target_error(e: Error) -> String {
    match e.kind() {
        ErrorKind::AlreadyExists => COLLISION.to_owned(),
        ErrorKind::PermissionDenied => "没有权限在所选位置创建副本，请选择可写的私人文件夹。".to_owned(),
        ErrorKind::StorageFull => "写入时磁盘空间不足，请释放空间或另选文件夹。".to_owned(),
        _ => format!("无法写入所选位置，请检查磁盘连接和文件夹。{e}"),
    }
}

#[cfg(windows)]
fn preflight(parent: &Path, required: u64) -> R<()> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let mut available = 0;
    let directory = HSTRING::from(parent.join("").as_os_str());
    unsafe { GetDiskFreeSpaceExW(&directory, Some(&mut available), None, None) }
        .map_err(|_| "无法检查目标位置的可用空间，请确认磁盘已连接且文件夹可访问。")?;
    check_space(available, required)
}

#[cfg(windows)]
fn publish(from: &Path, to: &Path) -> R<()> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::MoveFileW};
    // The destination must still be absent at commit time, even if another window raced us.
    unsafe { MoveFileW(&HSTRING::from(from.as_os_str()), &HSTRING::from(to.as_os_str())) }
        .map_err(|e| if to.symlink_metadata().is_ok() { COLLISION.to_owned() }
            else { format!("无法完成副本，请检查目标位置的写入权限。{e}") })
}

#[cfg(not(windows))]
fn publish(_from: &Path, _to: &Path) -> R<()> {
    Err("独立副本目前只支持 Windows。".into())
}

pub fn create(parent: &Path, name: &str, required: u64, write: impl FnOnce(&Path) -> R<()>) -> R<PathBuf> {
    let target = parent.join(name);
    match target.symlink_metadata() {
        Ok(_) => return Err(COLLISION.into()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(target_error(e)),
    }
    #[cfg(windows)]
    preflight(parent, required)?;
    let temp = tempfile::Builder::new().prefix(".zhishi-copy-").tempdir_in(parent).map_err(target_error)?;
    let result = write(temp.path()).and_then(|_| publish(temp.path(), &target));
    if let Err(reason) = result {
        let path = temp.path().display().to_string();
        return match temp.close() {
            Ok(()) => Err(reason),
            Err(_) => Err(format!("{reason} 未能清理临时目录 {path}，其中可能含私人学习资料，请勿将其用作副本。")),
        };
    }
    let _ = temp.keep();
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn quota_and_permission_are_actionable() {
        assert!(check_space(2 * MIB, 2 * MIB).is_ok());
        let error = check_space(2 * MIB, 2 * MIB + 1).unwrap_err();
        assert!(error.contains("需要 3 MiB") && error.contains("可用 2 MiB"));
        assert!(target_error(ErrorKind::PermissionDenied.into()).contains("可写"));
        assert!(target_error(ErrorKind::StorageFull.into()).contains("空间不足"));
    }

    #[test]
    fn failed_stage_can_retry_without_clobbering_a_racing_folder() {
        let sandbox = tempfile::tempdir().unwrap();
        let parent = sandbox.path();
        let fail = create(parent, "demo", 1, |p| {
            fs::write(p.join("first"), "partial").unwrap();
            Err("interrupted".into())
        });
        assert_eq!(fail.unwrap_err(), "interrupted");
        assert_eq!(fs::read_dir(parent).unwrap().count(), 0);
        let other = parent.join("demo");
        let race = create(parent, "demo", 1, |p| {
            fs::write(p.join("first"), "new").unwrap();
            fs::create_dir(&other).unwrap();
            fs::write(other.join("keep"), "original").unwrap();
            Ok(())
        });
        assert!(race.is_err());
        assert_eq!(fs::read_to_string(other.join("keep")).unwrap(), "original");
        assert!(!other.join("first").exists());
        assert_eq!(fs::read_dir(parent).unwrap().count(), 1);
    }
}
