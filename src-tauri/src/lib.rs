use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_store::StoreExt;
use uuid::Uuid;

const STORE_FILE: &str = "notes.json";
const NOTES_KEY: &str = "notes";

const DEFAULT_COLOR: &str = "#FFF5A5";
const DEFAULT_WIDTH: f64 = 280.0;
const DEFAULT_HEIGHT: f64 = 280.0;
const BASE_X: f64 = 160.0;
const BASE_Y: f64 = 140.0;
const CASCADE_STEP: f64 = 28.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub content: String,
    pub color: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The store is the single source of truth. Every command reads the full list,
/// mutates it, and writes it back — notes are few enough that this stays cheap.
fn load_notes(app: &AppHandle) -> Result<Vec<Note>, String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    match store.get(NOTES_KEY) {
        Some(value) => serde_json::from_value(value).map_err(|e| e.to_string()),
        None => Ok(Vec::new()),
    }
}

fn save_notes(app: &AppHandle, notes: &[Note]) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    let value = serde_json::to_value(notes).map_err(|e| e.to_string())?;
    store.set(NOTES_KEY, value);
    store.save().map_err(|e| e.to_string())?;

    // Lets the manager window keep its counter in sync without polling.
    let _ = app.emit("notes-changed", notes.len());
    Ok(())
}

fn window_label(id: &str) -> String {
    format!("note-{}", id)
}

fn spawn_note_window(app: &AppHandle, note: &Note) -> Result<(), String> {
    let label = window_label(&note.id);
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }

    WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Sticky Note")
        .inner_size(note.width, note.height)
        .position(note.x, note.y)
        .min_inner_size(180.0, 160.0)
        .decorations(false)
        .always_on_top(true)
        .transparent(true)
        .resizable(true)
        .skip_taskbar(true)
        .build()
        .map_err(|e| e.to_string())?;

    eprintln!("[diag] spawned note window label={label}");
    Ok(())
}

/// Cascade new notes so they never land exactly on top of each other.
fn next_position(index: usize) -> (f64, f64) {
    let step = (index % 10) as f64 * CASCADE_STEP;
    (BASE_X + step, BASE_Y + step)
}

#[tauri::command]
fn create_note(app: AppHandle) -> Result<String, String> {
    let mut notes = load_notes(&app)?;
    let (x, y) = next_position(notes.len());

    let note = Note {
        id: Uuid::new_v4().to_string(),
        content: String::new(),
        color: DEFAULT_COLOR.to_string(),
        x,
        y,
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT,
    };

    notes.push(note.clone());
    save_notes(&app, &notes)?;
    spawn_note_window(&app, &note)?;

    Ok(note.id)
}

#[tauri::command]
fn get_note(app: AppHandle, id: String) -> Option<Note> {
    eprintln!("[diag] get_note called id={id}");
    let loaded = load_notes(&app);
    match &loaded {
        Ok(notes) => eprintln!("[diag] load_notes ok, {} notes", notes.len()),
        Err(err) => eprintln!("[diag] load_notes FAILED: {err}"),
    }
    let found = loaded.ok()?.into_iter().find(|note| note.id == id);
    eprintln!("[diag] get_note -> found={}", found.is_some());
    found
}

#[tauri::command]
fn list_notes(app: AppHandle) -> Result<Vec<Note>, String> {
    load_notes(&app)
}

#[tauri::command]
fn update_note(app: AppHandle, id: String, content: String) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;
    note.content = content;
    save_notes(&app, &notes)
}

#[tauri::command]
fn update_note_color(app: AppHandle, id: String, color: String) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;
    note.color = color;
    save_notes(&app, &notes)
}

#[tauri::command]
fn update_note_geometry(
    app: AppHandle,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;
    note.x = x;
    note.y = y;
    note.width = width;
    note.height = height;
    save_notes(&app, &notes)
}

#[tauri::command]
fn close_note(app: AppHandle, id: String) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    notes.retain(|note| note.id != id);
    save_notes(&app, &notes)?;

    if let Some(window) = app.get_webview_window(&window_label(&id)) {
        window.close().map_err(|e| e.to_string())?;
    }

    Ok(())
}

fn build_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let new_note = MenuItem::with_id(app, "new_note", "Catatan Baru", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&new_note, &quit])?;

    TrayIconBuilder::with_id("main-tray")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Sticky Notes")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "new_note" => {
                if let Err(err) = create_note(app.clone()) {
                    eprintln!("failed to create note from tray: {err}");
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}

#[cfg(desktop)]
fn register_global_shortcut(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

    #[cfg(target_os = "macos")]
    let modifiers = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifiers = Modifiers::CONTROL | Modifiers::SHIFT;

    let new_note_shortcut = Shortcut::new(Some(modifiers), Code::KeyN);

    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(move |app, shortcut, event| {
                if shortcut == &new_note_shortcut && event.state() == ShortcutState::Pressed {
                    if let Err(err) = create_note(app.clone()) {
                        eprintln!("failed to create note from shortcut: {err}");
                    }
                }
            })
            .build(),
    )?;

    app.global_shortcut().register(new_note_shortcut)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();

            // Restore the previous session: one window per persisted note.
            match load_notes(&handle) {
                Ok(notes) => {
                    for note in &notes {
                        if let Err(err) = spawn_note_window(&handle, note) {
                            eprintln!("failed to restore note {}: {err}", note.id);
                        }
                    }
                }
                Err(err) => eprintln!("failed to load notes: {err}"),
            }

            build_tray(&handle)?;

            #[cfg(desktop)]
            register_global_shortcut(&handle)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            create_note,
            get_note,
            list_notes,
            update_note,
            update_note_color,
            update_note_geometry,
            close_note
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
