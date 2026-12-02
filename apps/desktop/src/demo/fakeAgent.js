// The MCP section's demo: a coding agent's terminal over the app, shown
// rather than run. The terminal is drawn here; what the agent does in the
// library goes through the web build's own catalog (search, a collection,
// its photos) and the app's own "show in app" handling, as the real MCP
// server's tools would (search_assets, manage_collections, show_in_app).

import { browserBridge } from "../api/browser/bridge";
import { emitCatalogChanged, listeners } from "../api/browser/state";

let term;
let body;

export function openTerminal() {
  if (term) return;
  const style = document.createElement("style");
  style.textContent = `
    .af-term { position: fixed; right: 24px; bottom: 24px; z-index: 2147483000; width: 500px; height: 300px;
      display: flex; flex-direction: column; border-radius: 12px; overflow: hidden; background: #0d0d0f;
      border: 1px solid rgba(255,255,255,.1); box-shadow: 0 24px 60px rgba(0,0,0,.55);
      font: 12px/1.55 "SF Mono", ui-monospace, Menlo, monospace; color: #e8e8ea; }
    .af-term-bar { height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: #19191c;
      color: #8e8e93; font: 500 12px/1 -apple-system, "PingFang SC", system-ui, sans-serif; }
    .af-term-bar i { width: 11px; height: 11px; border-radius: 50%; display: block; }
    .af-term-bar span { flex: 1; text-align: center; margin-right: 50px; }
    .af-term-body { flex: 1; padding: 14px 16px; overflow: hidden; white-space: pre-wrap; }
    .af-term .you { color: #fff; }
    .af-term .you::before { content: "> "; color: #8e8e93; }
    .af-term .tool { color: #e8e8ea; margin-top: 8px; }
    .af-term .tool::before { content: "⏺ "; color: #d97757; }
    .af-term .tool b { font-weight: 600; color: #fff; }
    .af-term .out { color: #8e8e93; padding-left: 18px; }
    .af-term .out::before { content: "⎿ "; }
    .af-term .say { margin-top: 10px; }
    .af-term .say::before { content: "⏺ "; color: #e8e8ea; }
    .af-term .caret { display: inline-block; width: 8px; height: 15px; background: #e8e8ea; vertical-align: -2px; animation: af-blink 1s steps(1) infinite; }
    @keyframes af-blink { 50% { opacity: 0; } }
  `;
  document.head.append(style);
  term = document.createElement("div");
  term.className = "af-term";
  term.innerHTML = `<div class="af-term-bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span>claude — ~/Pictures</span></div><div class="af-term-body"></div>`;
  body = term.querySelector(".af-term-body");
  document.body.append(term);
}

export function line(kind, html = "") {
  const el = document.createElement("div");
  el.className = kind;
  el.innerHTML = html;
  body.append(el);
  return el;
}

// The visitor's request, typed out with a caret.
export async function typeLine(text, sleep) {
  const el = line("you");
  const caret = document.createElement("span");
  caret.className = "caret";
  for (const ch of [...text]) {
    el.textContent += ch;
    el.append(caret);
    await sleep(70);
  }
  caret.remove();
}

// The agent's work, done in the library through the catalog's own methods.
export async function collectFog({ query, name }) {
  const found = await browserBridge.browseImages({ search: query, limit: 50 });
  const ids = found.map((asset) => asset.asset_id);
  const collection = await browserBridge.createCollection(name, "manual");
  await browserBridge.collectionAddItems(collection.collection_id, ids);
  emitCatalogChanged("collections");
  return ids;
}

export function showInApp(assetIds) {
  for (const reveal of listeners.agentReveal) reveal({ requestId: "demo", assetIds });
}
