use tauri::Manager;
#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
use tauri_plugin_window_state::{Builder as WindowStateBuilder, StateFlags};

mod agent_config;
mod chatgpt_auth;
mod error;
mod export;
mod fonts;
mod incoming;
mod kosync;
mod library;
mod open_paths;
mod pi_sessions;
mod preferences;
mod reading_log;
mod sync;
mod sync_config;

use library::LibraryStore;
use preferences::PreferencesStore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
                open_paths::handle_second_instance(app, args, cwd);
            }))
            .plugin(
                WindowStateBuilder::default()
                    .with_state_flags(
                        StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED,
                    )
                    .build(),
            )
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_litera_platform::init())
        .manage(open_paths::OpenedPaths::default())
        .manage(kosync::KosyncStatusState::default())
        .setup(|app| {
            let root_result = app.path().app_data_dir().map_err(|error| {
                error::AppError::storage_io(format!("Failed to resolve app data dir: {error}"))
            });
            // Without a data dir the font commands fail with unmanaged state.
            if let Ok(root) = &root_result {
                app.manage(fonts::FontStore::new(root));
            }
            let (library_store, preferences_store) = match root_result {
                Ok(root) => {
                    let library_result =
                        tauri::async_runtime::block_on(tauri::async_runtime::spawn_blocking({
                            let root = root.clone();
                            move || LibraryStore::initialize(root)
                        }))
                        .map_err(|error| {
                            error::AppError::storage_io(format!(
                                "Library initialization worker failed: {error}"
                            ))
                        })
                        .and_then(|result| result);
                    let preferences_result = PreferencesStore::initialize(root.clone());
                    match library_result {
                        Ok(store) => (
                            store,
                            preferences_result.unwrap_or_else(|error| {
                                eprintln!("[preferences] Initialization failed: {error}");
                                PreferencesStore::unavailable()
                            }),
                        ),
                        Err(error) => {
                            eprintln!("[library] Initialization failed: {error}");
                            (
                                LibraryStore::unavailable(root, error),
                                preferences_result.unwrap_or_else(|error| {
                                    eprintln!("[preferences] Initialization failed: {error}");
                                    PreferencesStore::unavailable()
                                }),
                            )
                        }
                    }
                }
                Err(error) => {
                    eprintln!("[library] Initialization failed: {error}");
                    (
                        LibraryStore::unavailable(std::path::PathBuf::new(), error),
                        PreferencesStore::unavailable(),
                    )
                }
            };
            app.manage(library_store);
            app.manage(preferences_store);

            #[cfg(desktop)]
            open_paths::enqueue_current_process_args(app.handle());

            if let Some(window) = app.get_webview_window("main") {
                // Apply chrome while hidden so the native title bar never flashes.
                #[cfg(target_os = "macos")]
                {
                    let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
                    let _ = window.set_title("");
                }
                #[cfg(any(windows, target_os = "linux"))]
                {
                    let _ = window.set_decorations(false);
                }
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            reading_log::record_sitting,
            reading_log::get_reading_logs,
            reading_log::sync_reading_logs,
            sync::sync_export_local_manifest,
            sync::sync_download_manifest,
            sync::sync_apply_merged_manifest,
            sync::sync_upload_manifest,
            sync::get_sync_state,
            sync::sync_estimate_upload,
            sync::sync_confirm_bulk_upload,
            sync::sync_upload_book_files,
            sync::sync_download_book_file,
            sync::sync_book_download_size,
            sync::sync_ensure_cover,
            sync::sync_sessions,
            sync::sync_note_result,
            sync_config::get_sync_config,
            sync_config::save_sync_config,
            sync_config::test_sync_connection,
            kosync::get_kosync_config,
            kosync::save_kosync_config,
            kosync::test_kosync_connection,
            kosync::get_kosync_status,
            kosync::kosync_pull,
            kosync::kosync_push,
            library::import_book,
            library::import_paths,
            incoming::import_incoming_book,
            open_paths::take_pending_open_paths,
            library::discard_import,
            library::read_import_bytes,
            library::save_book_metadata,
            library::update_book_metadata,
            library::update_book_curation,
            library::mark_book_started,
            library::list_books,
            library::get_book_open_context,
            library::read_book_bytes,
            library::open_book_bytes,
            library::delete_book,
            library::list_trashed_books,
            library::restore_trashed_book,
            library::purge_trashed_book,
            library::purge_all_trashed_books,
            library::update_reading_state,
            library::get_annotations,
            library::save_annotations,
            export::save_text_file,
            agent_config::get_agent_config,
            agent_config::get_agent_runtime_config,
            agent_config::get_memory_runtime_config,
            agent_config::save_agent_config,
            agent_config::save_memory_config,
            agent_config::add_custom_provider,
            agent_config::update_custom_provider,
            agent_config::delete_custom_provider,
            agent_config::switch_provider,
            agent_config::set_thinking_level,
            agent_config::list_remote_models,
            chatgpt_auth::chatgpt_login,
            chatgpt_auth::chatgpt_cancel_login,
            chatgpt_auth::chatgpt_logout,
            chatgpt_auth::chatgpt_refresh_models,
            preferences::get_preferences,
            preferences::save_preferences,
            preferences::get_ui_preferences,
            preferences::save_ui_preferences,
            preferences::list_system_fonts,
            fonts::import_incoming_font,
            fonts::list_imported_fonts,
            fonts::delete_imported_font,
            pi_sessions::create_agent_session,
            pi_sessions::list_agent_sessions,
            pi_sessions::load_agent_session,
            pi_sessions::append_agent_session_entries,
            pi_sessions::set_agent_session_leaf,
            pi_sessions::delete_agent_session,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                open_paths::enqueue_opened_urls(_app, urls);
            }
        });
}
