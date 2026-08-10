/**
 * Browser-only stand-in for the Tauri runtime.
 *
 * Loaded ONLY when the app runs in a plain browser (see `main.tsx`), behind an
 * `import.meta.env.DEV` guard — Vite drops it from `npm run build` output, so it
 * never ships. Inside a real Tauri window `__TAURI_INTERNALS__` already exists
 * and this file is skipped.
 *
 * It fakes just enough of the IPC layer to render and click through the UI:
 *   - the window label comes from `?window=note-<id>` (default `main`)
 *   - each note "window" is a browser popup pointed at that query string
 *   - notes live in `localStorage` because popups are separate JS contexts and
 *     cannot share an in-memory array
 *
 * That `localStorage` use is scaffolding for THIS FILE ONLY. Application code
 * never touches it — all real persistence goes through `tauri-plugin-store` in
 * Rust, per the project's architecture rule.
 *
 * What the mock cannot reproduce: transparency, always-on-top, the tray icon,
 * the global hotkey, real window drag/resize, and persistence to disk.
 */

import type { Note } from "./types";

const STORAGE_KEY = "sticky-notes-dev-mock";
const DEFAULT_COLOR = "#FFF5A5";

/* ------------------------------------------------------------------ store */

function readNotes(): Note[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Note[]) : [];
  } catch {
    return [];
  }
}

function writeNotes(notes: Note[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  emitEvent("notes-changed", notes.length);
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

// Keep every open popup's counter in sync when another window writes.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) {
    emitEvent("notes-changed", readNotes().length);
  }
});

/* ----------------------------------------------------------------- windows */

const label =
  new URLSearchParams(window.location.search).get("window") ?? "main";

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

  switch (cmd) {
    case "create_note": {
      const step = (notes.length % 10) * 28;
      const note: Note = {
        id: crypto.randomUUID(),
        content: "",
        color: DEFAULT_COLOR,
        x: 160 + step,
        y: 140 + step,
        width: 280,
        height: 280,
      };
      notes.push(note);
      writeNotes(notes);
      openNoteWindow(note);
      return note.id;
    }

    case "get_note":
      return notes.find((note) => note.id === args.id) ?? null;

    case "list_notes":
      return notes;

    case "update_note": {
      const note = notes.find((n) => n.id === args.id);
      if (note) {
        note.content = args.content;
        writeNotes(notes);
      }
      return null;
    }

    case "update_note_color": {
      const note = notes.find((n) => n.id === args.id);
      if (note) {
        note.color = args.color;
        writeNotes(notes);
      }
      return null;
    }

    case "update_note_geometry": {
      const note = notes.find((n) => n.id === args.id);
      if (note) {
        note.x = args.x;
        note.y = args.y;
        note.width = args.width;
        note.height = args.height;
        writeNotes(notes);
      }
      return null;
    }

    case "close_note": {
      writeNotes(notes.filter((note) => note.id !== args.id));
      window.close();
      return null;
    }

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
    `Not the real app: no transparency, always-on-top, tray, or hotkey.`,
);
