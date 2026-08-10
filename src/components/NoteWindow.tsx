import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import ColorPicker from "./ColorPicker";
import { Note, noteColor } from "../types";

const SAVE_DEBOUNCE_MS = 400;

interface Props {
  noteId: string;
}

function NoteWindow({ noteId }: Props) {
  const [note, setNote] = useState<Note | null>(null);
  const [content, setContent] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const contentTimer = useRef<number | null>(null);
  const geometryTimer = useRef<number | null>(null);
  const pendingContent = useRef<string | null>(null);
  const loaded = useRef(false);

  const flushContent = useCallback(async () => {
    if (contentTimer.current !== null) {
      window.clearTimeout(contentTimer.current);
      contentTimer.current = null;
    }
    if (pendingContent.current === null) return;

    const value = pendingContent.current;
    pendingContent.current = null;
    try {
      await invoke("update_note", { id: noteId, content: value });
    } catch (err) {
      console.error("update_note failed", err);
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
        setContent(found.content);
        loaded.current = true;
      })
      .catch((err) => {
        console.error("get_note failed", err);
        if (!cancelled) setLoadError(String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [noteId]);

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
    const onBlur = () => void flushContent();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      void flushContent();
    };
  }, [flushContent]);

  const handleChange = (value: string) => {
    setContent(value);
    pendingContent.current = value;

    if (contentTimer.current !== null) {
      window.clearTimeout(contentTimer.current);
    }
    contentTimer.current = window.setTimeout(() => {
      contentTimer.current = null;
      void flushContent();
    }, SAVE_DEBOUNCE_MS);
  };

  const handleColorChange = async (color: string) => {
    setNote((current) => (current ? { ...current, color } : current));
    try {
      await invoke("update_note_color", { id: noteId, color });
    } catch (err) {
      console.error("update_note_color failed", err);
    }
  };

  const handleClose = async () => {
    // Deleting is intentional: closing a note removes it from the store.
    if (contentTimer.current !== null) {
      window.clearTimeout(contentTimer.current);
      contentTimer.current = null;
    }
    pendingContent.current = null;
    try {
      await invoke("close_note", { id: noteId });
    } catch (err) {
      console.error("close_note failed", err);
    }
  };

  if (!note) {
    // A silent blank window is impossible to diagnose — say what went wrong.
    return (
      <div className="note note--loading" data-tauri-drag-region>
        {loadError && <pre className="note__error">{loadError}</pre>}
      </div>
    );
  }

  const colors = noteColor(note.color);

  return (
    <div className="note" style={{ background: colors.value }}>
      <div
        className="note__bar"
        data-tauri-drag-region
        style={{ background: colors.header }}
      >
        <ColorPicker value={note.color} onChange={handleColorChange} />
        <button
          type="button"
          className="note__close"
          onClick={handleClose}
          title="Hapus catatan"
          aria-label="Hapus catatan"
        >
          ×
        </button>
      </div>

      <textarea
        className="note__text"
        value={content}
        onChange={(event) => handleChange(event.target.value)}
        placeholder="Tulis sesuatu…"
        spellCheck={false}
        autoFocus
      />
    </div>
  );
}

export default NoteWindow;
