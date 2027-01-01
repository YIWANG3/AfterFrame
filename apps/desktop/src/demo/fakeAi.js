// AI repaint in the demo, shown rather than run: the panel is the app's own
// and so is the job, but the provider is a stand-in kept in memory (never in
// the visitor's storage, which the real web build shares) and Gemini's answer
// is a result made earlier. The photo and its repaint come from the site's
// before/after screenshot (scripts: demo-assets/).

import { applyAiPreference } from "../../shared/aiPreferences.mjs";
import { applyAiStyleChange } from "../../shared/aiStyles.mjs";
import beforeUrl from "../../demo-assets/repaint-before.jpg?url";
import afterUrl from "../../demo-assets/repaint-after.jpg?url";
import { browserBridge } from "../api/browser/bridge";
import { emitCatalogChanged, sessionTokens } from "../api/browser/state";
import { ingestFile } from "../api/browser/files";
import { blobToBase64 } from "../api/browser/llm";

const PROVIDER = { id: "p_demo", type: "nanobanana", name: "Gemini" };
const MODEL = "gemini-3-pro-image";
const GEMINI = "https://generativelanguage.googleapis.com/";

export const REPAINT_STEM = "capitol";

export function fakeRepaint() {
  let prefs = { providers: [PROVIDER], activeProvider: PROVIDER.id, selectedModels: { [PROVIDER.id]: MODEL } };
  let styles = null;
  Object.assign(browserBridge, {
    getAiPreferences: async () => prefs,
    updateAiPreferences: async (change) => {
      prefs = applyAiPreference(prefs, change);
      return prefs;
    },
    getAiStyles: async () => styles,
    updateAiStyles: async (change, builtIn) => (styles = applyAiStyleChange(styles, change, builtIn)),
    getAiProviderToken: async (id) => (id === PROVIDER.id ? { token: "demo" } : null),
  });
  // The job reads the token from here; in memory only (no persistTokens).
  sessionTokens.set(PROVIDER.id, { token: "demo" });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || "";
    if (!url.startsWith(GEMINI)) return realFetch(input, init);
    if (url.includes(":generateContent")) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const data = await blobToBase64(await (await realFetch(afterUrl)).blob());
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/jpeg", data } }] } }] });
    }
    return Response.json({
      models: [{ name: `models/${MODEL}`, displayName: "Nano Banana Pro", supportedGenerationMethods: ["generateContent"] }],
    });
  };
}

// The photo to repaint, in the library like an imported one.
export async function addRepaintPhoto() {
  const blob = await (await fetch(beforeUrl)).blob();
  await ingestFile(new File([blob], `${REPAINT_STEM}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
  emitCatalogChanged("assets");
}
