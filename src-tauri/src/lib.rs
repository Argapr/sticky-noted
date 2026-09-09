use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_store::StoreExt;
use uuid::Uuid;

const STORE_FILE: &str = "notes.json";
const NOTES_KEY: &str = "notes";

const RAIL_LABEL: &str = "rail";
const NOTE_LABEL_PREFIX: &str = "note-";

/// Rail window widths, logical pixels. Idle it is a sliver hugging the screen
/// edge so the desktop underneath stays clickable; expanded it is wide enough
/// for the tab strip plus the peek card, and must stay in step with
/// `--strip-idle` / `--peek-width` in `src/App.css`. Note that Windows will
/// not CREATE a window narrower than SM_CXMIN (136px) — see `spawn_rail`.
const RAIL_IDLE_WIDTH: f64 = 18.0;
const RAIL_EXPANDED_WIDTH: f64 = 430.0;
const RAIL_HEIGHT_RATIO: f64 = 0.72;
const RAIL_MIN_HEIGHT: f64 = 320.0;

const DEFAULT_COLOR: &str = "#FEEFA8";
const DEFAULT_WIDTH: f64 = 320.0;
const DEFAULT_HEIGHT: f64 = 330.0;
const CASCADE_STEP: f64 = 26.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    // `default` on every field the first release did not write keeps an
    // existing notes.json loadable instead of failing to deserialize.
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default = "default_color")]
    pub color: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "default_width")]
    pub width: f64,
    #[serde(default = "default_height")]
    pub height: f64,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

fn default_color() -> String {
    DEFAULT_COLOR.to_string()
}

fn default_width() -> f64 {
    DEFAULT_WIDTH
}

fn default_height() -> f64 {
    DEFAULT_HEIGHT
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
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

    // The rail redraws its tabs from this payload, so it never has to poll.
    let _ = app.emit("notes-changed", notes);
    Ok(())
}

fn window_label(id: &str) -> String {
    format!("{}{}", NOTE_LABEL_PREFIX, id)
}

/* ------------------------------------------------------------------- rail */

/// Where the rail sits on the primary monitor, in logical pixels. `right` is
/// the screen edge the rail stays glued to at every width.
struct RailBounds {
    right: f64,
    y: f64,
    height: f64,
}

fn rail_bounds(app: &AppHandle) -> RailBounds {
    let fallback = RailBounds {
        right: 1280.0,
        y: 100.0,
        height: RAIL_MIN_HEIGHT,
    };

    let Ok(Some(monitor)) = app.primary_monitor() else {
        return fallback;
    };

    let scale = monitor.scale_factor();
    // The work area already excludes the taskbar / dock, so the rail never
    // ends up drawing over it.
    let area = monitor.work_area();
    let size: LogicalSize<f64> = area.size.to_logical(scale);
    let position: LogicalPosition<f64> = area.position.to_logical(scale);

    // Centred vertically in the usable area.
    let height = (size.height * RAIL_HEIGHT_RATIO).max(RAIL_MIN_HEIGHT);
    let height = height.min(size.height);

    RailBounds {
        right: position.x + size.width,
        y: position.y + (size.height - height) / 2.0,
        height,
    }
}

fn spawn_rail(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window(RAIL_LABEL).is_some() {
        return Ok(());
    }

    let bounds = rail_bounds(app);

    let window = WebviewWindowBuilder::new(app, RAIL_LABEL, WebviewUrl::App("index.html".into()))
        .title("Sticky Notes")
        .inner_size(RAIL_IDLE_WIDTH, bounds.height)
        .position(bounds.right - RAIL_IDLE_WIDTH, bounds.y)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .resizable(false)
        .skip_taskbar(true)
        // Hovering the rail must not pull focus away from whatever the user is
        // typing in; only clicking a tab, which opens a note, should.
        .focused(false)
        .accept_first_mouse(true)
        .build()
        .map_err(|e| e.to_string())?;

    // Windows clamps a new window's width to SM_CXMIN (136px on a default
    // setup), so the `inner_size` above silently lands at ~132 instead of 18.
    // The strip is laid out against the window's right edge, so those extra
    // ~114px push it clean off the screen and the rail renders nothing at all.
    // A resize AFTER creation is not clamped, so ask a second time; the
    // top-left corner is preserved, which is already the idle position.
    window
        .set_size(LogicalSize::new(RAIL_IDLE_WIDTH, bounds.height))
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Grow the rail window only while the pointer is on it. A permanently wide
/// transparent window would swallow clicks meant for the desktop below.
#[tauri::command]
fn set_rail_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    let Some(window) = app.get_webview_window(RAIL_LABEL) else {
        return Ok(());
    };

    let width = if expanded {
        RAIL_EXPANDED_WIDTH
    } else {
        RAIL_IDLE_WIDTH
    };
    let bounds = rail_bounds(&app);

    // Move before resizing so the visible strip never drifts off the edge.
    window
        .set_position(LogicalPosition::new(bounds.right - width, bounds.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(LogicalSize::new(width, bounds.height))
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
fn show_rail(app: AppHandle) -> Result<(), String> {
    build_off_thread(&app, "show_rail", |app| {
        spawn_rail(app)?;
        if let Some(window) = app.get_webview_window(RAIL_LABEL) {
            window.show().map_err(|e| e.to_string())?;
        }
        Ok(())
    });
    Ok(())
}

/* ----------------------------------------------------- off-thread building */

/// Runs a window-creating closure off the main thread.
///
/// Tauri executes synchronous commands, tray menu handlers and global-shortcut
/// handlers on the main thread, and `WebviewWindowBuilder::new` documents that
/// on Windows `build()` deadlocks there. The failure is quiet and easy to
/// misread: the window itself appears, but its WebView2 child stays 0x0 and
/// hidden, so an undecorated transparent note window renders nothing at all
/// and looks exactly like a click that did nothing.
///
/// Every call site goes through here except the `setup` hook, which runs before
/// the event loop starts and is the one place building directly is safe.
/// Errors can no longer reach the caller, so they are logged instead.
fn build_off_thread<F>(app: &AppHandle, what: &'static str, build: F)
where
    F: FnOnce(&AppHandle) -> Result<(), String> + Send + 'static,
{
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(err) = build(&app) {
            eprintln!("{what} failed: {err}");
        }
    });
}

/* ------------------------------------------------------------ note window */

/// Cascade new notes just left of the rail so they never land exactly on top
/// of each other.
fn next_position(app: &AppHandle, index: usize) -> (f64, f64) {
    let bounds = rail_bounds(app);
    let step = (index % 8) as f64 * CASCADE_STEP;
    let x = bounds.right - RAIL_EXPANDED_WIDTH - DEFAULT_WIDTH + step;
    let y = bounds.y + step;
    (x.max(40.0), y.max(40.0))
}

fn spawn_note_window(app: &AppHandle, note: &Note) -> Result<(), String> {
    let label = window_label(&note.id);

    // Already open: just bring it forward.
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Sticky Note")
        .inner_size(note.width, note.height)
        .position(note.x, note.y)
        .min_inner_size(240.0, 220.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(note.pinned)
        .resizable(true)
        .skip_taskbar(true)
        .build()
        .map_err(|e| e.to_string())?;

    Ok(())
}

/* --------------------------------------------------------------- commands */

#[tauri::command]
fn list_notes(app: AppHandle) -> Result<Vec<Note>, String> {
    load_notes(&app)
}

#[tauri::command]
fn get_note(app: AppHandle, id: String) -> Option<Note> {
    load_notes(&app).ok()?.into_iter().find(|note| note.id == id)
}

#[tauri::command]
fn create_note(app: AppHandle) -> Result<Note, String> {
    let mut notes = load_notes(&app)?;
    let (x, y) = next_position(&app, notes.len());
    let now = now_ms();

    let note = Note {
        id: Uuid::new_v4().to_string(),
        title: String::new(),
        content: String::new(),
        color: DEFAULT_COLOR.to_string(),
        done: false,
        pinned: false,
        x,
        y,
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT,
        created_at: now,
        updated_at: now,
    };

    notes.push(note.clone());
    save_notes(&app, &notes)?;

    let spawned = note.clone();
    build_off_thread(&app, "spawn_note_window", move |app| {
        spawn_note_window(app, &spawned)
    });

    Ok(note)
}

#[tauri::command]
fn open_note(app: AppHandle, id: String) -> Result<(), String> {
    let notes = load_notes(&app)?;
    let note = notes
        .into_iter()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;

    build_off_thread(&app, "spawn_note_window", move |app| {
        spawn_note_window(app, &note)
    });

    Ok(())
}

#[tauri::command]
fn save_note(app: AppHandle, id: String, title: String, content: String) -> Result<i64, String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;

    note.title = title;
    note.content = content;
    note.updated_at = now_ms();
    let saved_at = note.updated_at;

    save_notes(&app, &notes)?;
    Ok(saved_at)
}

#[tauri::command]
fn set_note_color(app: AppHandle, id: String, color: String) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;

    note.color = color;
    note.updated_at = now_ms();
    save_notes(&app, &notes)
}

/// "Mark complete" keeps the note; the rail just renders it as finished.
#[tauri::command]
fn set_note_done(app: AppHandle, id: String, done: bool) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;

    note.done = done;
    note.updated_at = now_ms();
    save_notes(&app, &notes)
}

#[tauri::command]
fn set_note_pinned(app: AppHandle, id: String, pinned: bool) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    let note = notes
        .iter_mut()
        .find(|note| note.id == id)
        .ok_or_else(|| format!("note {} not found", id))?;

    note.pinned = pinned;
    save_notes(&app, &notes)?;

    if let Some(window) = app.get_webview_window(&window_label(&id)) {
        window.set_always_on_top(pinned).map_err(|e| e.to_string())?;
    }

    Ok(())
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

/// Close the window but keep the note — it stays reachable from the rail.
#[tauri::command]
fn close_note_window(app: AppHandle, id: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&window_label(&id)) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Permanent: drops the note from the store and closes its window.
#[tauri::command]
fn delete_note(app: AppHandle, id: String) -> Result<(), String> {
    let mut notes = load_notes(&app)?;
    notes.retain(|note| note.id != id);
    save_notes(&app, &notes)?;

    if let Some(window) = app.get_webview_window(&window_label(&id)) {
        window.close().map_err(|e| e.to_string())?;
    }

    Ok(())
}

/* ------------------------------------------------------------ tray & setup */

fn build_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let new_note = MenuItem::with_id(app, "new_note", "Catatan Baru", true, None::<&str>)?;
    let rail_item = MenuItem::with_id(app, "show_rail", "Tampilkan Rail", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&new_note, &rail_item, &quit])?;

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
            "show_rail" => {
                if let Err(err) = show_rail(app.clone()) {
                    eprintln!("failed to show rail: {err}");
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

            // The rail is the app's only permanent surface; note windows are
            // opened on demand from it, not restored one-per-note at startup.
            spawn_rail(&handle)?;

            build_tray(&handle)?;

            #[cfg(desktop)]
            register_global_shortcut(&handle)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_notes,
            get_note,
            create_note,
            open_note,
            save_note,
            set_note_color,
            set_note_done,
            set_note_pinned,
            update_note_geometry,
            close_note_window,
            delete_note,
            set_rail_expanded,
            show_rail
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
