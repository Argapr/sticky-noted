import React from "react";
import ReactDOM from "react-dom/client";

async function bootstrap() {
  // In a plain browser there is no Tauri runtime, so App.tsx would crash on
  // `getCurrentWindow()`. Stub it first — this branch is compiled away by
  // `npm run build` and never runs inside a real Tauri window.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    await import("./dev-mock");
  }

  // Imported dynamically so the stub is installed before App reads the label.
  const { default: App } = await import("./App");

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void bootstrap();
