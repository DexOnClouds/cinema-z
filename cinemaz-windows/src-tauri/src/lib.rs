mod player;
mod sync;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_libmpv::init())
        .manage(sync::SyncManager::new())
        .invoke_handler(tauri::generate_handler![
            sync::list_active_rooms,
            sync::host_room,
            sync::join_room,
            sync::update_display_name,
            sync::update_local_file,
            sync::send_control,
            sync::send_heartbeat,
            sync::send_chat,
            sync::send_typing,
            sync::leave_room,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}