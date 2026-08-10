export interface Note {
  id: string;
  content: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NoteColor {
  name: string;
  /** Note body background. */
  value: string;
  /** Slightly darker shade used for the titlebar strip. */
  header: string;
}

export const NOTE_COLORS: NoteColor[] = [
  { name: "Kuning", value: "#FFF5A5", header: "#F5E77C" },
  { name: "Pink", value: "#FFD4E5", header: "#F7BBD3" },
  { name: "Mint", value: "#C9F2DA", header: "#AEE4C6" },
  { name: "Biru", value: "#CFE5FF", header: "#B3D4F7" },
  { name: "Lavender", value: "#E3D7FA", header: "#CCBBF2" },
];

export const NOTE_LABEL_PREFIX = "note-";

export function noteColor(value: string): NoteColor {
  return NOTE_COLORS.find((color) => color.value === value) ?? NOTE_COLORS[0];
}
