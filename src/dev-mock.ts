/**
 * Browser-only stand-in for the Tauri runtime.
 *
 * Loaded ONLY when the app runs in a plain browser (see `main.tsx`), behind an
 * `import.meta.env.DEV` guard — Vite drops it from `npm run build` output, so it
 * never ships. Inside a real Tauri window `__TAURI_INTERNALS__` already exists
 * and this file is skipped.
 *
 * It fakes just enough of the IPC layer to click through the UI:
 *   - the window label comes from `?window=note-<id>` (default `rail`)
 *   - each note window is a browser popup pointed at that query string
 *   - notes live in `localStorage` because popups are separate JS contexts and
 *     cannot share an in-memory array
 *
 * That `localStorage` use is scaffolding for THIS FILE ONLY. Application code
 * never touches it — all real persistence goes through `tauri-plugin-store` in
 * Rust, per the project's architecture rule.
 *
 * What the mock cannot reproduce: transparency, always-on-top, the tray icon,
 * the global hotkey, real window drag/resize, and — most visibly — the rail
 * window growing and shrinking on hover. In the browser the rail simply sits
 * against the right edge of the viewport at full width.
 *
 * Because of that last point the collapsed 14px strip ends up marooned in a
 * full-page void instead of filling its own sliver of a window, so this file
 * also sets `data-dev-preview` on <html>; dev-preview.css hangs a wider hover
 * lane and a "hover here" hint off it. Preview scaffolding, same as everything
 * else here — see the bottom of this file.
 */

import "./dev-preview.css";
import type { Note } from "./types";

const STORAGE_KEY = "sticky-notes-dev-mock";
const DEFAULT_COLOR = "#FEEFA8";

/* ------------------------------------------------------------------ store */

/**
 * Sample notes for the very first browser preview. Without them the rail has
 * nothing to show and the page looks empty, which says nothing about the
 * design. Only seeded when the key is absent, so deleting every note in the
 * preview leaves it genuinely empty instead of refilling itself.
 */
function seedNotes(): Note[] {
  const now = Date.now();
  const sample = (
    title: string,
    color: string,
    content: string,
    done = false,
  ): Note => ({
    id: crypto.randomUUID(),
    title,
    content,
    color,
    done,
    pinned: false,
    x: 180,
    y: 140,
    width: 320,
    height: 330,
    createdAt: now,
    updatedAt: now,
  });

  return [
    sample(
      "office",
      "#CFE4FF",
      "- kirim laporan ke pak budi\n- follow up invoice\n- meeting jam 3",
    ),
    sample("groceries", "#C2EFD3", "kopi, telur, roti, minyak goreng"),
    sample(
      "hold my lid",
      "#E4D8FB",
      "- work on the clamp design\n- cek toleransi cetakan\n- print ulang prototipe",
    ),
    sample("side-project", "#FEEFA8", "rail dock buat sticky notes", true),
  ];
}

function readNotes(): Note[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      const seeded = seedNotes();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return JSON.parse(raw) as Note[];
  } catch {
    return [];
  }
}

function writeNotes(notes: Note[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  emitEvent("notes-changed", notes);
}

/* ----------------------------------------------------------- event plumbing */

type Callback = (payload: unknown) => void;

const callbacks = new Map<number, Callback>();
/** event name -> callback ids registered for it */
const listeners = new Map<string, Set<number>>();
let nextCallbackId = 1;

function emitEvent(event: string, payload: unknown): void {
  for (const id of listeners.get(event) ?? []) {
    callbacks.get(id)?.({ event, id, payload });
  }
}

// Keep every open popup in sync when another window writes.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) emitEvent("notes-changed", readNotes());
});

/* ----------------------------------------------------------------- windows */

const label =
  new URLSearchParams(window.location.search).get("window") ?? "rail";

function openNoteWindow(note: Note): void {
  window.open(
    `${window.location.origin}/?window=note-${note.id}`,
    `note-${note.id}`,
    `popup=yes,width=${Math.round(note.width)},height=${Math.round(note.height)},left=${Math.round(note.x)},top=${Math.round(note.y)}`,
  );
}

/* ---------------------------------------------------------------- commands */

function handleCommand(cmd: string, args: Record<string, any>): unknown {
  const notes = readNotes();
  const find = (id: string) => notes.find((note) => note.id === id);

  switch (cmd) {
    case "list_notes":
      return notes;

    case "get_note":
      return find(args.id) ?? null;

    case "create_note": {
      const now = Date.now();
      const step = (notes.length % 8) * 26;
      const note: Note = {
        id: crypto.randomUUID(),
        title: "",
        content: "",
        color: DEFAULT_COLOR,
        done: false,
        pinned: false,
        x: 180 + step,
        y: 140 + step,
        width: 320,
        height: 330,
        createdAt: now,
        updatedAt: now,
      };
      notes.push(note);
      writeNotes(notes);
      openNoteWindow(note);
      return note;
    }

    case "open_note": {
      const note = find(args.id);
      if (note) openNoteWindow(note);
      return null;
    }

    case "save_note": {
      const note = find(args.id);
      if (!note) return 0;
      note.title = args.title;
      note.content = args.content;
      note.updatedAt = Date.now();
      writeNotes(notes);
      return note.updatedAt;
    }

    case "set_note_color": {
      const note = find(args.id);
      if (note) {
        note.color = args.color;
        note.updatedAt = Date.now();
        writeNotes(notes);
      }
      return null;
    }

    case "set_note_done": {
      const note = find(args.id);
      if (note) {
        note.done = args.done;
        note.updatedAt = Date.now();
        writeNotes(notes);
      }
      return null;
    }

    case "set_note_pinned": {
      const note = find(args.id);
      if (note) {
        note.pinned = args.pinned;
        writeNotes(notes);
      }
      return null;
    }

    case "update_note_geometry": {
      const note = find(args.id);
      if (note) {
        note.x = args.x;
        note.y = args.y;
        note.width = args.width;
        note.height = args.height;
        writeNotes(notes);
      }
      return null;
    }

    case "close_note_window":
      window.close();
      return null;

    case "delete_note": {
      writeNotes(notes.filter((note) => note.id !== args.id));
      window.close();
      return null;
    }

    // No window to resize in a browser tab — the rail is laid out against the
    // viewport edge instead.
    case "set_rail_expanded":
    case "show_rail":
      return null;

    /* --- event plugin --- */

    case "plugin:event|listen": {
      const id = args.handler as number;
      const set = listeners.get(args.event) ?? new Set<number>();
      set.add(id);
      listeners.set(args.event, set);
      return id;
    }

    case "plugin:event|unlisten":
      listeners.get(args.event)?.delete(args.eventId);
      return null;

    /* --- window plugin --- */

    case "plugin:window|scale_factor":
      return window.devicePixelRatio;

    case "plugin:window|outer_position":
      return { x: window.screenX, y: window.screenY };

    case "plugin:window|inner_size":
      return {
        width: window.innerWidth * window.devicePixelRatio,
        height: window.innerHeight * window.devicePixelRatio,
      };

    case "plugin:window|close":
      window.close();
      return null;

    case "plugin:window|start_dragging":
      return null;

    default:
      console.warn(`[dev-mock] unhandled command: ${cmd}`);
      return null;
  }
}

/* ------------------------------------------------------------ installation */

(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label } },

  transformCallback(callback: Callback, once = false): number {
    const id = nextCallbackId++;
    callbacks.set(id, (payload) => {
      if (once) callbacks.delete(id);
      callback(payload);
    });
    return id;
  },

  unregisterCallback(id: number): void {
    callbacks.delete(id);
  },

  async invoke(cmd: string, args: Record<string, any> = {}): Promise<unknown> {
    return handleCommand(cmd, args ?? {});
  },

  convertFileSrc: (path: string) => path,
};

(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener(event: string, eventId: number): void {
    listeners.get(event)?.delete(eventId);
  },
};

// Browser resizing stands in for a real window resize so the debounced
// geometry save in NoteWindow can actually be exercised.
window.addEventListener("resize", () => {
  emitEvent("tauri://resize", {
    width: window.innerWidth * window.devicePixelRatio,
    height: window.innerHeight * window.devicePixelRatio,
  });
});

console.info(
  `[dev-mock] Tauri runtime stubbed — window label "${label}". ` +
    `Not the real app: no transparency, always-on-top, tray, hotkey, or ` +
    `hover-driven rail resize.`,
);

// Flags the DOM for the browser-only preview affordances in App.css. In a real
// Tauri window this file never loads, so the shipped styles are untouched.
document.documentElement.dataset.devPreview =
  label === "rail" ? "rail" : "note";
