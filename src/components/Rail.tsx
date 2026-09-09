import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Note, noteColor, noteExcerpt, noteTitle } from "../types";

/** Keep the window wide until the collapse animation has finished playing. */
const COLLAPSE_DELAY_MS = 220;
/** Small grace period so a flick across a gap does not close the peek. */
const PEEK_LEAVE_MS = 90;
/**
 * Each tab juts further left than the one above it, so an open rail reads as a
 * fanned-out stack rather than a flush column. Capped because the staircase
 * has to stay inside the rail window's expanded width — past this many notes
 * the remaining tabs share the deepest step.
 */
const MAX_STAIR_DEPTH = 5;

function Rail() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [open, setOpen] = useState(false);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [peekTop, setPeekTop] = useState(0);

  const dockRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const widthTimer = useRef<number | null>(null);
  const peekTimer = useRef<number | null>(null);
  const isWide = useRef(false);

  /* --------------------------------------------------------- window width */

  // The rail window is a sliver at rest so clicks land on the desktop behind
  // it. It only grows to full width while the pointer is actually on it.
  const setWindowWide = useCallback((wide: boolean) => {
    if (widthTimer.current !== null) {
      window.clearTimeout(widthTimer.current);
      widthTimer.current = null;
    }

    const apply = () => {
      if (isWide.current === wide) return;
      isWide.current = wide;
      void invoke("set_rail_expanded", { expanded: wide }).catch((err) =>
        console.error("set_rail_expanded failed", err),
      );
    };

    // Grow first, shrink last: the panel needs room before it animates out,
    // and needs to finish animating back in before the room is taken away.
    if (wide) apply();
    else widthTimer.current = window.setTimeout(apply, COLLAPSE_DELAY_MS);
  }, []);

  /* --------------------------------------------------------------- notes */

  useEffect(() => {
    invoke<Note[]>("list_notes")
      .then(setNotes)
      .catch((err) => console.error("list_notes failed", err));

    let disposed = false;
    let unlisten: (() => void) | undefined;

    listen<Note[]>("notes-changed", (event) => setNotes(event.payload))
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((err) => console.error("listen failed", err));

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // A peeked note that disappears (deleted elsewhere) must not keep the card up.
  useEffect(() => {
    if (peekId && !notes.some((note) => note.id === peekId)) setPeekId(null);
  }, [notes, peekId]);

  /* ------------------------------------------------------------ hovering */

  const collapse = useCallback(() => {
    setOpen(false);
    setPeekId(null);
    setWindowWide(false);
  }, [setWindowWide]);

  const handleEnter = () => {
    setWindowWide(true);
    setOpen(true);
  };

  const handleLeave = () => {
    collapse();
  };

  // Pointer left the webview entirely (e.g. straight off the screen edge).
  useEffect(() => {
    const onWindowLeave = () => collapse();
    document.addEventListener("mouseleave", onWindowLeave);
    window.addEventListener("blur", onWindowLeave);
    return () => {
      document.removeEventListener("mouseleave", onWindowLeave);
      window.removeEventListener("blur", onWindowLeave);
    };
  }, [collapse]);

  const hoverTab = (note: Note) => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current);
      peekTimer.current = null;
    }
    setPeekId(note.id);
  };

  const unhoverTab = () => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null;
      setPeekId(null);
    }, PEEK_LEAVE_MS);
  };

  // Align the peek card with the tab that opened it.
  useLayoutEffect(() => {
    if (!peekId) return;
    const tab = tabRefs.current.get(peekId);
    const dock = dockRef.current;
    if (!tab || !dock) return;

    const offset = tab.getBoundingClientRect().top - dock.getBoundingClientRect().top;
    setPeekTop(offset);
  }, [peekId, notes]);

  /* ------------------------------------------------------------- actions */

  const handleOpen = async (id: string) => {
    collapse();
    try {
      await invoke("open_note", { id });
    } catch (err) {
      console.error("open_note failed", err);
    }
  };

  const handleCreate = async () => {
    collapse();
    try {
      await invoke<Note>("create_note");
    } catch (err) {
      console.error("create_note failed", err);
    }
  };

  useEffect(() => {
    return () => {
      if (widthTimer.current !== null) window.clearTimeout(widthTimer.current);
      if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    };
  }, []);

  /* -------------------------------------------------------------- render */

  const peeked = notes.find((note) => note.id === peekId) ?? null;

  const depth = Math.min(Math.max(notes.length - 1, 0), MAX_STAIR_DEPTH);

  return (
    <div
      className="rail-shell"
      data-open={open ? "true" : "false"}
      style={{ "--stack-depth": depth } as React.CSSProperties}
    >
      <div
        ref={dockRef}
        className="dock"
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
      >
        <div className="dock__tabs">
          {notes.map((note, index) => {
            const colors = noteColor(note.color);
            return (
              <button
                key={note.id}
                type="button"
                ref={(element) => {
                  if (element) tabRefs.current.set(note.id, element);
                  else tabRefs.current.delete(note.id);
                }}
                className="tab"
                data-done={note.done ? "true" : "false"}
                data-active={note.id === peekId ? "true" : "false"}
                style={
                  {
                    background: colors.strip,
                    "--i": Math.min(index, MAX_STAIR_DEPTH),
                  } as React.CSSProperties
                }
                onPointerEnter={() => hoverTab(note)}
                onPointerLeave={unhoverTab}
                onClick={() => void handleOpen(note.id)}
                title={noteTitle(note)}
              >
                <span className="tab__label">{noteTitle(note)}</span>
              </button>
            );
          })}

          {/* With no notes at all there would be nothing on screen to aim at,
              so the "new note" action takes a tab's place until the first one
              exists. */}
          {notes.length === 0 && (
            <button
              type="button"
              className="tab tab--new"
              onClick={() => void handleCreate()}
              title="Catatan baru"
            >
              <span className="tab__label">+ Catatan</span>
            </button>
          )}
        </div>

        {notes.length > 0 && (
          <button
            type="button"
            className="dock__add"
            onClick={() => void handleCreate()}
            title="Catatan baru"
            aria-label="Catatan baru"
          >
            +
          </button>
        )}

        {peeked && (
          <article
            className="peek"
            style={{
              top: peekTop,
              background: noteColor(peeked.color).value,
              borderColor: noteColor(peeked.color).edge,
            }}
            onPointerEnter={() => hoverTab(peeked)}
            onPointerLeave={unhoverTab}
            onClick={() => void handleOpen(peeked.id)}
          >
            <h2 className="peek__title" data-done={peeked.done ? "true" : "false"}>
              {noteTitle(peeked)}
            </h2>
            <p className="peek__body">{noteExcerpt(peeked) || "Catatan kosong"}</p>
          </article>
        )}
      </div>
    </div>
  );
}

export default Rail;
