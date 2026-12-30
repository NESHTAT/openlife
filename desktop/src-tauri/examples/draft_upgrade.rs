//! Test-only WebView host. Never bundled with the desktop application.
use std::{env, thread, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    let args: Vec<_> = env::args().collect();
    let port: u16 = args[1].parse().unwrap();
    let write = args[2] == "write";
    let protected = args[3] != "plain";
    let mock_key = args[3] == "sealed";
    #[cfg(target_os = "macos")]
    let profile = u128::from_str_radix(&args[4], 16).unwrap().to_be_bytes();
    let mut session = String::new();
    std::io::stdin().read_line(&mut session).unwrap();
    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_secs(100));
                handle.exit(1);
            });
            #[cfg(target_os = "macos")]
            if args[2] == "clean" {
                // WebKit needs an initialized run loop before removing the test store.
                WebviewWindowBuilder::new(app, "cleanup", WebviewUrl::External("about:blank".parse()?))
                    .incognito(true)
                    .visible(false)
                    .build()?;
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let result = async {
                        if handle.fetch_profile_identifiers().await?.contains(&profile) {
                            handle.remove_profile(profile).await?;
                        }
                        Ok::<_, tauri::Error>(())
                    }
                    .await;
                    handle.exit(i32::from(result.is_err()));
                });
                return Ok(());
            }
            let origin = format!("http://127.0.0.1:{port}");
            let url = format!("{origin}/app/record").parse()?;
            let script = format!(
                "(() => {{const write={write}, protectedDraft={protected}, mockKey={mock_key}, session={session};\n{}\n}})()",
                include_str!("draft_upgrade.js")
            );
            let builder = WebviewWindowBuilder::new(app, "probe", WebviewUrl::External(url));
            #[cfg(target_os = "macos")]
            let builder = builder.profile_identifier(profile);
            #[cfg(not(target_os = "macos"))]
            let builder = builder.data_directory(args[5].clone().into());
            builder
                .on_navigation(move |url| url.origin().ascii_serialization() == origin)
                .on_document_title_changed(|window, title| {
                    if title.starts_with("Draft probe: ") {
                        println!("{title}");
                        if title == "Draft probe: OK" {
                            window.app_handle().exit(0);
                        } else if title.starts_with("Draft probe: failed: ") {
                            window.app_handle().exit(1);
                        }
                    }
                })
                .initialization_script(script)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Draft upgrade probe failed");
}
