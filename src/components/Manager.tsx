import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Note } from "../types";

const SHORTCUT_HINT =
  navigator.userAgent.includes("Mac") ? "⌘ + Shift + N" : "Ctrl + Shift + N";

function Manager() {
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const notes = await invoke<Note[]>("list_notes");
      setCount(notes.length);
    } catch (err) {
      console.error("list_notes failed", err);
    }
  }, []);

  useEffect(() => {
    void refresh();

    let disposed = false;
    let unlisten: (() => void) | undefined;

    listen<number>("notes-changed", (event) => setCount(event.payload))
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((err) => console.error("listen failed", err));

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [refresh]);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke<string>("create_note");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="manager">
      <h1 className="manager__title">Sticky Notes</h1>

      <p className="manager__count">
        <strong>{count}</strong> catatan aktif
      </p>

      <button
        type="button"
        className="manager__add"
        onClick={handleCreate}
        disabled={busy}
      >
        + Catatan Baru
      </button>

      {error && <p className="manager__error">{error}</p>}

      <p className="manager__hint">Hotkey global: {SHORTCUT_HINT}</p>
    </main>
  );
}

export default Manager;
