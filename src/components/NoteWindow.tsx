import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import ColorPicker from "./ColorPicker";
import { Note, noteColor, relativeTime } from "../types";

const SAVE_DEBOUNCE_MS = 400;

interface Props {
  noteId: string;
}

function NoteWindow({ noteId }: Props) {
  const [note, setNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [savedAt, setSavedAt] = useState(0);
  const [savedLabel, setSavedLabel] = useState("now");
  const [error, setError] = useState<string | null>(null);

  const saveTimer = useRef<number | null>(null);
  const geometryTimer = useRef<number | null>(null);
  const pending = useRef<{ title: string; content: string } | null>(null);
  const loaded = useRef(false);

  const flush = useCallback(async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (!pending.current) return;

    const draft = pending.current;
    pending.current = null;
    try {
      const at = await invoke<number>("save_note", { id: noteId, ...draft });
      setSavedAt(at);
    } catch (err) {
      console.error("save_note failed", err);
    }
  }, [noteId]);

  // Load this window's note. If it is gone from the store, the window is stale.
  useEffect(() => {
    let cancelled = false;

    invoke<Note | null>("get_note", { id: noteId })
      .then((found) => {
        if (cancelled) return;
        if (!found) {
          void getCurrentWindow().close();
          return;
        }
        setNote(found);
        setTitle(found.title);
        setContent(found.content);
        setSavedAt(found.updatedAt);
        loaded.current = true;
      })
      .catch((err) => {
        console.error("get_note failed", err);
        // A note window is transparent and undecorated, so a silent failure
        // here leaves an invisible rectangle on screen — which reads as "the
        // whole app is broken" rather than "this one note would not load".
        if (!cancelled) setError(String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [noteId]);

  // "Saved · now" has to keep ageing while the window sits open.
  useEffect(() => {
    setSavedLabel(relativeTime(savedAt));
    const timer = window.setInterval(() => setSavedLabel(relativeTime(savedAt)), 20_000);
    return () => window.clearInterval(timer);
  }, [savedAt]);

  // Persist position/size after the user finishes moving or resizing.
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const persistGeometry = async () => {
      if (!loaded.current) return;
      try {
        const scale = await appWindow.scaleFactor();
        const position = (await appWindow.outerPosition()).toLogical(scale);
        const size = (await appWindow.innerSize()).toLogical(scale);
        await invoke("update_note_geometry", {
          id: noteId,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
        });
      } catch (err) {
        console.error("update_note_geometry failed", err);
      }
    };

    const schedule = () => {
      if (geometryTimer.current !== null) {
        window.clearTimeout(geometryTimer.current);
      }
      geometryTimer.current = window.setTimeout(() => {
        geometryTimer.current = null;
        void persistGeometry();
      }, SAVE_DEBOUNCE_MS);
    };

    const register = async () => {
      const unlistenMoved = await appWindow.onMoved(schedule);
      const unlistenResized = await appWindow.onResized(schedule);
      if (disposed) {
        unlistenMoved();
        unlistenResized();
        return;
      }
      unlisteners.push(unlistenMoved, unlistenResized);
    };

    void register();

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
      if (geometryTimer.current !== null) {
        window.clearTimeout(geometryTimer.current);
        geometryTimer.current = null;
      }
    };
  }, [noteId]);

  // Don't lose the tail of a sentence when the window loses focus or closes.
  useEffect(() => {
    const onBlur = () => void flush();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      void flush();
    };
  }, [flush]);

  const queueSave = (nextTitle: string, nextContent: string) => {
    pending.current = { title: nextTitle, content: nextContent };

    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void flush();
    }, SAVE_DEBOUNCE_MS);
  };

  const handleTitle = (value: string) => {
    setTitle(value);
    queueSave(value, content);
  };

  const handleContent = (value: string) => {
    setContent(value);
    queueSave(title, value);
  };

  const handleColor = async (color: string) => {
    setNote((current) => (current ? { ...current, color } : current));
    try {
      await invoke("set_note_color", { id: noteId, color });
    } catch (err) {
      console.error("set_note_color failed", err);
    }
  };

  const handlePin = async () => {
    if (!note) return;
    const pinned = !note.pinned;
    setNote({ ...note, pinned });
    try {
      await invoke("set_note_pinned", { id: noteId, pinned });
    } catch (err) {
      console.error("set_note_pinned failed", err);
    }
  };

  const handleComplete = async () => {
    if (!note) return;
    await flush();
    try {
      await invoke("set_note_done", { id: noteId, done: !note.done });
      await invoke("close_note_window", { id: noteId });
    } catch (err) {
      console.error("set_note_done failed", err);
    }
  };

  // Closing keeps the note — it stays in the rail. Only Delete removes it.
  const handleClose = async () => {
    await flush();
    try {
      await invoke("close_note_window", { id: noteId });
    } catch (err) {
      console.error("close_note_window failed", err);
    }
  };

  const handleDelete = async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pending.current = null;
    try {
      await invoke("delete_note", { id: noteId });
    } catch (err) {
      console.error("delete_note failed", err);
    }
  };

  if (!note) {
    return (
      <div className="card card--loading" data-tauri-drag-region>
        {error && <p className="card__error">Gagal memuat catatan: {error}</p>}
      </div>
    );
  }

  const colors = noteColor(note.color);

  return (
    <div
      className="card"
      style={{ background: colors.value, borderColor: colors.edge }}
    >
      <header className="card__head" data-tauri-drag-region>
        <span className="card__grip" data-tauri-drag-region aria-hidden>
          <i />
          <i />
        </span>

        <input
          className="card__title"
          value={title}
          onChange={(event) => handleTitle(event.target.value)}
          placeholder="Untitled note"
          spellCheck={false}
        />

        <span className="card__saved">Saved · {savedLabel}</span>

        <button
          type="button"
          className="card__pin"
          data-on={note.pinned ? "true" : "false"}
          onClick={() => void handlePin()}
          title={note.pinned ? "Lepas pin" : "Selalu di atas"}
          aria-label="Selalu di atas"
        >
          ✦
        </button>
      </header>

      <div className="card__rule" style={{ background: colors.edge }} />

      <textarea
        className="card__body"
        value={content}
        onChange={(event) => handleContent(event.target.value)}
        placeholder="Tulis sesuatu…"
        spellCheck={false}
        autoFocus
      />

      <footer className="card__foot">
        <ColorPicker value={note.color} onChange={handleColor} />

        <div className="card__actions">
          <button
            type="button"
            className="act act--danger"
            onClick={() => void handleDelete()}
          >
            Delete
          </button>
          <button type="button" className="act" onClick={() => void handleComplete()}>
            {note.done ? "Mark active" : "Mark complete"}
          </button>
          <button type="button" className="act" onClick={() => void handleClose()}>
            Close
          </button>
        </div>
      </footer>
    </div>
  );
}

export default NoteWindow;
