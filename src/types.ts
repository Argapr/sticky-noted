export interface Note {
  id: string;
  title: string;
  content: string;
  color: string;
  /** "Mark complete" — the note stays in the rail but reads as finished. */
  done: boolean;
  /** Keeps this note's own window above everything else. */
  pinned: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  createdAt: number;
  updatedAt: number;
}

export interface NoteColor {
  name: string;
  /** Note body background. */
  value: string;
  /** Stronger shade used for the rail tab so it reads at 14px wide. */
  strip: string;
  /** Hairline used for the header rule and the ruled margin. */
  edge: string;
}

export const NOTE_COLORS: NoteColor[] = [
  { name: "Kuning", value: "#FEEFA8", strip: "#FBDD6B", edge: "#E4CB74" },
  { name: "Pink", value: "#FFD8E4", strip: "#FBB9CF", edge: "#EDB6C8" },
  { name: "Mint", value: "#C2EFD3", strip: "#96E0B4", edge: "#9BD5B4" },
  { name: "Biru", value: "#CFE4FF", strip: "#A7C9F8", edge: "#AFC9EC" },
  { name: "Lavender", value: "#E4D8FB", strip: "#C7B0F5", edge: "#C4B2E8" },
];

export const NOTE_LABEL_PREFIX = "note-";

export function noteColor(value: string): NoteColor {
  return NOTE_COLORS.find((color) => color.value === value) ?? NOTE_COLORS[0];
}

/** What the rail tab and the peek card show as a heading. */
export function noteTitle(note: Note): string {
  const title = note.title.trim();
  if (title) return title;

  const firstLine = note.content.trim().split("\n")[0]?.trim();
  return firstLine || "Untitled note";
}

/** Body text minus the line already used as a fallback title. */
export function noteExcerpt(note: Note): string {
  const body = note.content.trim();
  if (!body) return "";
  if (note.title.trim()) return body;

  return body.split("\n").slice(1).join("\n").trim();
}

export function relativeTime(timestamp: number): string {
  if (!timestamp) return "belum";

  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return "now";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}
