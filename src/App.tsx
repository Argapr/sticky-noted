import { getCurrentWindow } from "@tauri-apps/api/window";
import Manager from "./components/Manager";
import NoteWindow from "./components/NoteWindow";
import { NOTE_LABEL_PREFIX } from "./types";
import "./App.css";

// Every window loads this same index.html; the window label decides what renders.
const label = getCurrentWindow().label;

function App() {
  if (label.startsWith(NOTE_LABEL_PREFIX)) {
    return <NoteWindow noteId={label.slice(NOTE_LABEL_PREFIX.length)} />;
  }

  return <Manager />;
}

export default App;
