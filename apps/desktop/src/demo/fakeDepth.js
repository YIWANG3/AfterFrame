// Scene depth in the demo, shown rather than run: the panel, the mask and the
// text behind the subject are the app's own; each sample photo's depth map was
// made earlier by the desktop app's own model (Depth Anything V2).

import { browserBridge } from "../api/browser/bridge";
import { assets } from "../api/browser/state";

const maps = import.meta.glob("../../demo-assets/depth/*.webp", { query: "?url", import: "default", eager: true });

export function fakeDepth() {
  browserBridge.capabilities = { ...browserBridge.capabilities, depth: true };
  Object.assign(browserBridge, {
    getDepthModel: async () => ({ path: "", name: "Depth Anything V2", isCustom: false }),
    pickDepthModel: async () => null,
    resetDepthModel: async () => null,
    computeDepth: async ({ sourcePath, checkOnly }) => {
      if (checkOnly) return null;
      const url = maps[`../../demo-assets/depth/${assets.find((asset) => asset.image_path === sourcePath)?.stem}.webp`];
      if (!url) throw new Error("No depth map for this photo in the demo.");
      const [blob] = await Promise.all([fetch(url).then((response) => response.blob()), new Promise((done) => { setTimeout(done, 500); })]);
      return { outputPath: URL.createObjectURL(blob), cached: false };
    },
  });
}
