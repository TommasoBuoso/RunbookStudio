#![cfg(windows)]
use runbook_publisher::Archive;
use std::{fs, os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle}};
use windows_sys::Win32::Storage::{CloudFilters::*, FileSystem::*};

#[test]
#[ignore = "requires the Windows Cloud Files filter; registers only an isolated temporary sync root"]
fn isolated_always_full_cloud_source_remains_savable() {
    let root = tempfile::tempdir().unwrap();
    let path: Vec<u16> = root.path().as_os_str().encode_wide().chain(Some(0)).collect();
    let name: Vec<u16> = "Runbook isolated validation\0".encode_utf16().collect();
    let registration = CF_SYNC_REGISTRATION { StructSize: std::mem::size_of::<CF_SYNC_REGISTRATION>() as u32,
        ProviderName: name.as_ptr(), ProviderVersion: name.as_ptr(), ..Default::default() };
    let policies = CF_SYNC_POLICIES { StructSize: std::mem::size_of::<CF_SYNC_POLICIES>() as u32,
        Hydration: CF_HYDRATION_POLICY { Primary: CF_HYDRATION_POLICY_FULL, Modifier: 0 },
        Population: CF_POPULATION_POLICY { Primary: CF_POPULATION_POLICY_PARTIAL, Modifier: 0 },
        InSync: 0, HardLink: 0, PlaceholderManagement: CF_PLACEHOLDER_MANAGEMENT_POLICY_CONVERT_TO_UNRESTRICTED };
    let result = unsafe { CfRegisterSyncRoot(path.as_ptr(), &registration, &policies, CF_REGISTER_FLAG_DISABLE_ON_DEMAND_POPULATION_ON_ROOT) };
    assert!(result >= 0, "isolated CfRegisterSyncRoot unavailable: 0x{:08x}", result as u32);
    struct Registration(Vec<u16>);
    impl Drop for Registration { fn drop(&mut self) { let result = unsafe { CfUnregisterSyncRoot(self.0.as_ptr()) }; assert!(result >= 0, "temporary sync root cleanup failed: {result:#x}"); } }
    let _registration = Registration(path);
    let archive = Archive::open(root.path()).unwrap();
    let mut project = archive.create().unwrap();
    let source = root.path().join("progetti").join(&project.project().id).join("progetto.json");
    let file = fs::OpenOptions::new().read(true).write(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(&source).unwrap();
    let result = unsafe { CfConvertToPlaceholder(file.as_raw_handle(), b"runbook-isolated".as_ptr() as *const _, 16,
        CF_CONVERT_FLAG_ALWAYS_FULL | CF_CONVERT_FLAG_MARK_IN_SYNC, std::ptr::null_mut(), std::ptr::null_mut()) };
    eprintln!("CfConvertToPlaceholder HRESULT={result:#x}");
    assert!(result >= 0, "isolated CfConvertToPlaceholder unavailable: 0x{:08x}", result as u32);
    drop(file);
    let file = fs::OpenOptions::new().read(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(&source).unwrap();
    let mut info: FILE_ATTRIBUTE_TAG_INFO = unsafe { std::mem::zeroed() };
    assert_ne!(unsafe { GetFileInformationByHandleEx(file.as_raw_handle(), FileAttributeTagInfo, &mut info as *mut _ as *mut _, std::mem::size_of_val(&info) as u32) }, 0);
    eprintln!("Cloud attributes={:#x}, tag={:#x}, state={:#x}", info.FileAttributes, info.ReparseTag, unsafe { CfGetPlaceholderStateFromAttributeTag(info.FileAttributes, info.ReparseTag) });
    drop(file);
    let mut candidate = project.project().clone(); candidate.title = "Resident cloud source".into();
    project.save(candidate).unwrap();
    assert_eq!(archive.open_project(&project.project().id).unwrap().project().title, "Resident cloud source");
}
