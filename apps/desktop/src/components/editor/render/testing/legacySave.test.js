// The frozen copy of what the agent's edit gave the save (legacySave.js's
// legacyEditArgs) against the live handler (agent/renderBridge.js's handleEdit):
// the same arguments for every recipe of the corpus, so the copy is right.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { localFileUrl } from "../../../../utils/format";
import { agentEntries } from "./saveCorpus";
import { legacyEditArgs } from "./legacySave";

const bridge = vi.hoisted(() => ({ request: null, saved: null, reply: null }));
vi.mock("../../../../api", () => ({
  default: {
    onAgentRender: (handler) => { bridge.request = handler; return () => {}; },
    sendAgentRenderResult: (_id, result) => { bridge.reply = result; },
    quickRegister: async () => ({ asset_id: "new" }),
  },
}));
vi.mock("../saveImage", () => ({ saveEditedImage: async (ctx) => { bridge.saved = ctx; } }));

const STICKER = { naturalWidth: 900, naturalHeight: 600 };

// An <img> that loads at once, as handleEdit's loadImage makes one.
class Picture {
  naturalWidth = STICKER.naturalWidth;
  naturalHeight = STICKER.naturalHeight;
  set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
  get src() { return this.url; }
}

beforeAll(async () => {
  vi.stubGlobal("Image", Picture);
  const { registerRenderBridge } = await import("../../../../agent/renderBridge");
  registerRenderBridge();
});

async function todays(payload) {
  bridge.saved = null;
  bridge.reply = null;
  await bridge.request({ requestId: 1, kind: "edit", payload });
  if (bridge.reply.error) throw new Error(bridge.reply.error);
  return bridge.saved;
}

const frozen = (payload) => legacyEditArgs(payload, Object.assign(new Picture(), { url: localFileUrl(payload.imagePath) }), {
  loadImage: async (path) => Object.assign(new Picture(), { url: localFileUrl(path) }),
});

// What can be compared: no layer ids (a counter), no functions, the pictures by URL.
const comparable = (args) => JSON.parse(JSON.stringify({
  ...args,
  sourceImage: args.sourceImage.src,
  transformedPreview: args.transformedPreview.src,
  layers: args.layers.map(({ id: _id, ...layer }) => layer),
}));

describe("legacyEditArgs", () => {
  it("gives the save what handleEdit gives it, for every recipe of the corpus", async () => {
    for (const { recipe } of agentEntries()) {
      const payload = { imagePath: "/photos/agent.jpg", savePath: "/out/agent.png", quality: 0.9, ...recipe };
      const live = await todays(payload);
      const copy = await frozen(payload);
      expect(Object.keys(copy).sort()).toEqual(Object.keys(live).sort());
      expect(comparable(copy)).toEqual(comparable(live));
      expect(typeof copy.drawLayersToCtx).toBe("function");
      expect(copy.layers.map(copy.isLayerRenderable)).toEqual(live.layers.map(live.isLayerRenderable));
    }
  });

  it("throws where handleEdit does", async () => {
    for (const layers of [[{ type: "text" }], [{ type: "sticker" }], [{ type: "shape" }]]) {
      const payload = { imagePath: "/photos/agent.jpg", savePath: "/out/agent.png", layers };
      const live = await todays(payload).catch((error) => error.message);
      await expect(frozen(payload)).rejects.toThrow(live);
    }
  });
});
