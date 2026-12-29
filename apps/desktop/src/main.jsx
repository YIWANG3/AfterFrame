import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { renderWithTestApi } from "./loadTestApi";
import i18n from "./i18n";
import "./index.css";
import "./fonts";

// Tahoe 皮肤:桌面版去掉了系统标题栏(hiddenInset),侧栏让位与拖拽区只在 Electron 里生效
if (/Electron/i.test(navigator.userAgent)) {
  document.documentElement.classList.add("electron");
  // html.platform-win32 swaps the macOS shell (traffic-light gutters, the
  // self-drawn rounded corner) for the Windows one: see index.css.
  if (api.platform) document.documentElement.classList.add(`platform-${api.platform}`);
  // Fullscreen: the window fills the screen, so the self-drawn 26px corner and
  // the traffic-light gutters go away (html.fs).
  api.onFullscreen((flag) => document.documentElement.classList.toggle("fs", flag));
  // Interface scale is page zoom: CSS pixels shrink or grow with it, the
  // traffic lights macOS draws don't. --ui-zoom lets index.css size the room
  // it leaves them in screen points (--pt).
  const setZoom = (scale) => { if (Number(scale) > 0) document.documentElement.style.setProperty("--ui-zoom", String(scale)); };
  Promise.resolve(api.getUiScale()).then(setZoom).catch(() => {});
  api.onUiScale(setZoom);
}
import "./ui/scrollFlag";
import "./ui/pointerFocus";
import api from "./api";
import { watchGraphics } from "./graphicsLoss";

// <html lang> follows the UI language (index.html ships "en"), so Chinese
// renders with Chinese glyph forms rather than a Japanese fallback face.
document.documentElement.lang = i18n.language;
i18n.on("languageChanged", (lng) => { document.documentElement.lang = lng; });

// vibepin annotation overlay (dev only) — Alt+A to mark up the live UI, the
// daemon on :7331 collects feedback and Claude Code picks it up. Stripped in
// production builds (import.meta.env.DEV is false there).
// NB: don't id this "__vibepin" — a named element id becomes window.__vibepin
// (named-access), which collides with the global the overlay script uses.
if (import.meta.env.DEV && !document.getElementById("__vibepin_loader")) {
  const s = document.createElement("script");
  s.id = "__vibepin_loader";
  s.src = "http://127.0.0.1:7331/annotate.js";
  document.head.appendChild(s);
}

watchGraphics();
renderWithTestApi(api.testApi, () => ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
));
