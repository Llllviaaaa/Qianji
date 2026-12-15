// Establish the cascade before App and its plugin views import component styles.
import "./styles/index.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorHandlers } from "./lib/crashLogger";
import { queryClient } from "./lib/queryClient";
// dsh-claude-style's bundled faces (OFL): Inter for the UI, Noto Serif for prose, JetBrains Mono for code.
// Noto Sans SC carries the CJK glyphs: without it Chinese falls back to whatever the OS ships, which
// has only regular and bold, so every in-between weight snapped to bold and Latin/CJK weights disagreed.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/noto-sans-sc/wght.css";
import "@fontsource-variable/noto-serif/wght.css";
// Noto Serif SC sets the home greeting. The package is cut into unicode-range slices, so the window
// fetches only the few that hold the glyphs actually drawn.
import "@fontsource-variable/noto-serif-sc/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";

// tokens.css defaults to the dark palette; until App reads settings, follow the system so the
// first frames of a light window do not draw dark chips. App overwrites this once settings load.
document.documentElement.dataset.theme ??= window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
installGlobalErrorHandlers();

async function bootstrap(): Promise<void> {
  if (import.meta.env.DEV) {
    const fixture = new URLSearchParams(window.location.search).get("fixture");
    if (fixture !== null && fixture !== "") {
      const { applyDevFixture } = await import("./dev/devFixtures");
      applyDevFixture(fixture);
    }
  }

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}

void bootstrap();
