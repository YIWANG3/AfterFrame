// A save on canvases that draw nothing and write down every call made of them
// (recordingContext.js), and what stands in for the main process, the encoder and a
// camera's picture, which write into the same log: what a save does is the calls it makes.
// All of them as one text, to the last digit, or as a hash of it.
//
// Only tests import this. They put it in the place of the product's modules, so nothing
// here imports what saves:
//
//   vi.mock("../../../api", async () => (await import("./testing/recordedSave")).bridge);
//   vi.mock("./encodeCanvas", async () => (await import("./testing/recordedSave")).encoder);
//   vi.mock("../mockups", async (original) => ({ ...(await original()), ...(await import("./testing/recordedSave")).cameras }));

import { createHash } from "node:crypto";
import { vi } from "vitest";
import { recorder } from "./recordingContext";

// The save that is recorded: its entry of the corpus (saveCorpus.js) and where it writes. One
// at a time.
const running = { entry: null, log: null, nameOf: null, camera: null };
const write = (...call) => { running.log.push(call); };

/** src/api: the main process, as the entry has it (its `source`). */
export const bridge = {
  default: {
    // Without a recipe to store: saveRecipe.test.js has those.
    has: (name) => name !== "prepareEditRecipe" && !(running.entry.source === "web" && name === "processAndSave"),
    fileVersion: async () => (running.entry.source === "changed" ? "written since" : "as loaded"),
    processAndSave: async (args) => {
      write("api", "processAndSave", args);
      if (running.entry.source === "sharp-fails") throw new Error("unsupported image format");
    },
    saveImage: async (...args) => { write("api", "saveImage", ...args); },
    quickRegister: async (...args) => {
      write("api", "quickRegister", ...args);
      return { asset_id: "saved" };
    },
    overwriteOriginal: async (id, edit) => {
      write("api", "overwriteOriginal", id, edit);
      return { catalog: { asset_id: "photo" } };
    },
  },
};

/** encodeCanvas.js: which canvas, as what, at which quality (none for a PNG). */
export const encoder = {
  encodeCanvas: async (canvas, mime, quality) => {
    write("encode", running.nameOf(canvas), mime, quality);
    return `bytes of ${running.nameOf(canvas)}`;
  },
};

/** What mockups.js loads a camera's picture with; its other exports stay the product's. */
export const cameras = {
  loadMockupImage: async () => running.camera,
  mockupImageIfLoaded: () => running.camera,
};

/**
 * `save(r)` on canvases of its own (`r`, a recorder): { log, saved } or { log, error }, what it
 * called and what it came to. What it says to console.error is in the log too.
 */
export async function recorded(entry, save) {
  const r = recorder();
  const camera = entry.camera === "missing" ? null : r.picture("camera", 1143, 849);
  Object.assign(running, { entry, log: r.log, nameOf: r.nameOf, camera });
  vi.stubGlobal("document", r.document);
  const said = vi.spyOn(console, "error").mockImplementation((message) => write("console.error", String(message)));
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    return { log: r.log, saved: await save(r) };
  } catch (error) {
    return { log: r.log, error: error.message };
  } finally {
    said.mockRestore();
    warned.mockRestore();
    vi.unstubAllGlobals();
  }
}

// JSON writes a number as the shortest text that is that number and no other. What it has no
// word for goes by its name.
const exactly = (_key, value) => {
  if (typeof value !== "number" || (Number.isFinite(value) && !Object.is(value, -0))) return value;
  return Object.is(value, -0) ? "-0" : String(value);
};

/** All of a recorded save, a call a line, then what it came to. Nothing is rounded: two saves
 *  have the same text only where every number of every call is the same to the last bit. */
export const textOf = ({ log, saved, error }) => (
  [...log, error === undefined ? ["saved", saved] : ["error", error]].map((line) => `${JSON.stringify(line, exactly)}\n`).join("")
);

export const hashOf = (run) => createHash("sha256").update(textOf(run)).digest("hex").slice(0, 16);
