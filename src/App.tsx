import { getCurrentWindow } from "@tauri-apps/api/window";
import Rail from "./components/Rail";
import NoteWindow from "./components/NoteWindow";
import { NOTE_LABEL_PREFIX } from "./types";
import "./App.css";

// Every window loads this same index.html; the window label decides what
// renders: the edge rail, or one note card.
const label = getCurrentWindow().label;

function App() {
  if (label.startsWith(NOTE_LABEL_PREFIX)) {
    return <NoteWindow noteId={label.slice(NOTE_LABEL_PREFIX.length)} />;
  }

  return <Rail />;
}

export default App;
