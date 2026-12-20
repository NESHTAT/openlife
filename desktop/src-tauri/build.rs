fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=src/status_menu.m");
        cc::Build::new()
            .file("src/status_menu.m")
            .flag("-fobjc-arc")
            .compile("openlife_status_menu");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }
    let app =
        tauri_build::AppManifest::new().commands(&["desktop_mode", "system_audio", "background"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(app)).unwrap();
}
