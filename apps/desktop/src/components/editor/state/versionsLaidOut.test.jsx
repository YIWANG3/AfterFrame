// A framed photo whose picture becomes another version of it, and back: the editor's history,
// its env and its selection as EditorOverlay puts them together, on the real layout. The
// frame says the same and a selected line of it stays selected.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EXIF, logoOfNeed, measure, registry } from "../doc/testing/todaysFrame";

vi.mock("../../../api", () => ({ default: {
  getAssetDetailById: async () => ({ image_metadata: EXIF["Canon R5"] }),
  getWatermarkProfile: async () => ({ author: "Y" }),
  listFrameTemplates: async () => [],
} }));
vi.mock("../render/brandLogos", async (original) => ({
  ...(await original()),
  loadLogoRegistry: async () => ({ base: registry, registry, svgs: {} }),
  prepareLogoNeed: async (need) => logoOfNeed(need),
}));
vi.mock("../render/drawLayers", async (original) => ({ ...(await original()), loadLayerFonts: async () => {} }));
vi.mock("../textState", async (original) => ({ ...(await original()), measureTextWidthDOM: (...args) => measure(...args) }));

const { patchPhoto } = await import("../doc/commands");
const { componentFromBuiltin } = await import("../doc/components");
const { BASE_STATE } = await import("../doc/testing/v1Edit");
const { useEditDocument } = await import("./useEditDocument");
const { useLayerSelection } = await import("./useLayerSelection");
const { useLayoutEnv } = await import("./useLayoutEnv");

const ORIGINAL = { w: 6000, h: 4000 };
const REPAINT = { w: 1536, h: 1024 };

let root;
let hooks; // what they returned last
const seen = []; // of each render: which version is shown, what is selected, what the frame says
const envRef = { current: null };
const cropViewRef = { current: { zoom: 1 } };
const setCropView = (next) => { cropViewRef.current = next; };
const item = { asset_id: "a" };
const plain = { ready: true, key: "as it is", draw: () => null };
const whenGraded = async () => {};
function Host({ sids, sizes }) {
  const edits = useEditDocument({ cropViewRef, setCropView }, { envRef });
  const { doc } = edits.edit;
  const { sid } = doc.artboards[0].children.find(({ id }) => id === "photo").source;
  const size = sid === "s1" ? ORIGINAL : REPAINT;
  const env = useLayoutEnv({
    open: true, item, itemKey: "a", active: true, doc, sourceImage: { naturalWidth: size.w, naturalHeight: size.h },
    sids, sizes, plain, whenGraded, envRef, layoutOf: edits.edit.transition.layoutOf,
  });
  const selection = useLayerSelection({ doc, layout: edits.layout });
  hooks = { edits, env, selection };
  const words = Object.values(env.layout?.resolved ?? {}).flat().map(({ text }) => text).filter(Boolean);
  seen.push({ sid, selected: [...selection.selectedIds], words, exif: env.env?.exif?.[sid]?.camera_model ?? null, rendition: env.env?.renditions?.[sid] ?? null });
  return null;
}
const show = (props) => act(async () => root.render(<Host {...props} />));

beforeEach(() => {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: () => ({ ...on, style: {}, getContext: () => null }) };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  seen.length = 0;
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("another version of the photo is laid out from the first with the photo's own EXIF, and a selected line of its frame stays selected", async () => {
  const known = { sids: ["s1", "s2"], sizes: { s1: ORIGINAL, s2: REPAINT } };
  await show({ sids: ["s1"], sizes: { s1: ORIGINAL } });
  await act(async () => hooks.edits.seed(BASE_STATE, { s1: ORIGINAL, source: { assetId: 1, path: "/a.jpg" } }));
  await act(async () => { hooks.edits.applyTemplate(componentFromBuiltin({ id: "overlay-exif" }), { exif: EXIF["Canon R5"] }); });
  await act(async () => hooks.selection.selectLayers(["frame/exif"]));
  const { words } = seen.at(-1);
  expect(words.join()).toContain("ISO");
  // Known before the step: the env has it, and nothing else changed.
  await show(known);
  const { version } = hooks.env.env;
  seen.length = 0;
  await act(async () => {
    hooks.edits.command((doc) => patchPhoto({ ...doc, sources: { ...doc.sources, s2: { ...doc.sources.s1, path: "/r.png" } } }, { source: { kind: "source", sid: "s2" } }));
  });
  expect(seen[0]).toEqual({ sid: "s2", selected: ["frame/exif"], words, exif: "Canon EOS R5", rendition: REPAINT });
  await act(async () => hooks.edits.undo());
  await act(async () => hooks.edits.redo());
  expect(seen.map(({ sid }) => sid)).toEqual(expect.arrayContaining(["s1", "s2"]));
  for (const render of seen) expect(render).toMatchObject({ selected: ["frame/exif"], words, exif: "Canon EOS R5" });
  expect(hooks.env.env.version).toBe(version);
});
