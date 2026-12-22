import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ missing: [], loadSystemFontFamilies: vi.fn(async () => []) }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: { releaseOriginal: vi.fn() } }));
vi.mock("../fontFamilies", () => ({ loadSystemFontFamilies: env.loadSystemFontFamilies }));
vi.mock("../render/drawLayers", () => ({ missingFonts: (texts) => env.missing.filter((name) => texts.includes(name)) }));
vi.mock("../doc/layout", async (original) => ({ ...(await original()), needsResources: ({ fonts = [] }) => ({ fonts }) }));
// What of the document is missing: openRecipe.test.js.
vi.mock("../openRecipe", async (original) => ({ ...(await original()), isLacking: ({ lacks }) => !!lacks }));

import { effectHost } from "../../../testing/effectHost";
import { OPENING_TOASTS } from "../openRecipe";
import { outputOf } from "./savedOutput";
import { useHeldOriginal } from "./useHeldOriginal";
import { useReopenedEdit } from "./useReopenedEdit";

const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const FIELD = { renditionKey: "of s.jpg", modelKey: "m", canvas: {} };
const PICTURE = { renditionKey: "of s.jpg" };
const FRONT = { id: "front", type: "text", text: "front", zPosition: 1 };
const BEHIND = { id: "behind", type: "text", text: "behind", zPosition: 0.5 };
const LUT = { id: "l", name: "L", strength: 1 };
const recipeOf = ({ maskKeys = null, ...more } = {}) => ({ recipe: { render: { maskKeys } }, missing: [], lut: null, ...more });
const WITH_DEPTH = recipeOf({ maskKeys: { s1: {} } });

let compute; // how the depth comes: { field }, or nothing where it can't be made
let settle;
let refresh;
let toasts;
beforeEach(() => {
  env.missing = [];
  env.loadSystemFontFamilies.mockClear();
  compute = vi.fn(async () => ({ field: FIELD }));
  settle = vi.fn(async ({ isWanted = () => true }) => isWanted());
  refresh = vi.fn(async () => {});
  toasts = [];
});

// The editor around it: `layers` and `lut` as they are by now, `opened` as they were opened.
function mount(patch = {}) {
  const asOpened = { layers: patch.layers ?? [FRONT], lut: patch.lut ?? null };
  let host = null;
  host = effectHost(({ owner, recipe, doc = {}, depth, rendition = PICTURE, library = { luts: [] }, overwriteReason = null }) => {
    const original = useHeldOriginal(owner, { reopens: !!recipe });
    const parts = (of) => ({ layers: of.layers, state: { lut: of.lut }, offBoard: [] });
    const field = (!depth.cleared && depth.field) || null;
    return {
      original,
      ...useReopenedEdit({
        recipe, opened: { overwriteReason }, original, doc, rendition, envRef: { current: {} }, luts: { library, refresh },
        // Of the document there is by then, not the one of this render.
        partsNow: ({ asOpened: first } = {}) => parts(first ? asOpened : { layers: [FRONT], lut: null, ...host?.props }),
        depth: {
          ...depth, field,
          compute: async () => {
            const made = await compute();
            if (made) host.render({ depth: { ...host.props.depth, ...made } });
          },
          clear: () => host.render({ depth: { cleared: true } }),
        },
        settle: (...args) => settle(...args),
        savedOf: ({ layers: drawn, state }) => ({ layers: drawn, lut: state.lut, depthField: field }),
        pushToast: ({ key, title }) => toasts.push([key, title]), t: (key, values) => (values ? `${key} ${values.names}` : key),
      }),
    };
  }, { owner: "a", recipe: recipeOf(), depth: {}, ...patch });
  return host;
}
const written = (host) => host.result.original.stay.written;
async function begun(patch, how = { isAsSaved: true }) {
  const host = mount(patch);
  host.result.begin(how);
  await settled();
  await settled();
  return host;
}

describe("a photo that is opened as it is", () => {
  it("is not waited for, nor asked anything about", async () => {
    const host = mount({ recipe: null, depth: { field: FIELD }, layers: [BEHIND] });
    await settled();
    expect(host.result).toMatchObject({ lacksDepth: false, depthForSave: FIELD, overwriteReason: null });
    expect(host.result.keptBack()).toBe(null);
    expect(await host.result.settle({ limit: 0, isWanted: () => true })).toBe(true);
    expect([compute, refresh, env.loadSystemFontFamilies].map((asked) => asked.mock.calls.length)).toEqual([0, 0, 0]);
    expect(settle).toHaveBeenCalledTimes(1);
  });
});

describe("what the file holds of an edit that is opened again", () => {
  it("is what was opened, once all it is drawn with has come", async () => {
    let come;
    settle = vi.fn(() => new Promise((resolve) => { come = () => resolve(true); }));
    const host = await begun({ layers: [FRONT] });
    expect(written(host)).toBe(undefined);
    host.render({ layers: [FRONT, BEHIND] }); // edited meanwhile
    come();
    await settled();
    expect(written(host)).toEqual(outputOf({ layers: [FRONT] }));
  });

  it("is nothing of it where opening it made it another", async () => {
    expect(written(await begun({}, { isAsSaved: false }))).toBe(null);
  });

  it("has the LUTs' files as the library has them by now", async () => {
    let listed;
    refresh = vi.fn(() => new Promise((resolve) => { listed = resolve; }));
    const host = await begun({ recipe: recipeOf({ lut: { ...LUT, state: "same" } }), lut: LUT });
    expect([written(host), settle.mock.calls.length]).toEqual([undefined, 0]);
    listed();
    await settled();
    await settled();
    expect(written(host)).toEqual(outputOf({ layers: [FRONT], lut: LUT }));
  });

  it("is not told of the opening before, nor is that waited for", async () => {
    let come;
    settle = vi.fn(() => new Promise((resolve) => { come = resolve; }));
    const host = await begun();
    const { stay } = host.result.original;
    host.render({ owner: "b" });
    come(true);
    await settled();
    expect([stay.written, written(host)]).toEqual([undefined, undefined]);
  });

  it("is waited for by a save, for as long as that waits", async () => {
    let come;
    settle = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { come = resolve; })).mockResolvedValue(true);
    const host = await begun();
    const isWanted = vi.fn(() => true);
    const saving = host.result.settle({ limit: 1000, isWanted });
    expect(await host.result.settle({ limit: 0, isWanted })).toBe(false);
    expect(await host.result.settle({ limit: 1000, isWanted: () => false })).toBe(false);
    come(true);
    expect(await saving).toBe(true);
    expect(written(host)).toBeTruthy();
  });
});

describe("the depth it was saved with", () => {
  it("is made by itself, once it is known of which picture, and saved with again", async () => {
    let made;
    compute = vi.fn(() => new Promise((resolve) => { made = () => resolve({ field: FIELD }); }));
    const host = await begun({ recipe: WITH_DEPTH, layers: [BEHIND], rendition: null });
    expect([compute.mock.calls.length, host.result.lacksDepth]).toEqual([0, true]);
    host.render({ rendition: PICTURE });
    host.render();
    expect(compute).toHaveBeenCalledTimes(1);
    // Without it what is behind the subject would be in front: a save is told that it is not known.
    expect([host.result.depthForSave, written(host), host.result.keptBack()]).toEqual([undefined, undefined, null]);
    made();
    await settled();
    await settled();
    expect(host.result).toMatchObject({ lacksDepth: false, depthForSave: FIELD });
    expect(written(host)).toEqual(outputOf({ layers: [BEHIND], depthField: FIELD }));
    expect(toasts).toEqual([]);
  });

  it("that can't be made is said once, and nothing is saved until it is cleared or nothing is behind the subject", async () => {
    compute = vi.fn(async () => null);
    const host = await begun({ recipe: WITH_DEPTH, layers: [BEHIND] });
    host.render();
    // In the card a save that waited for it says it in too (useEditorSave).
    expect([toasts, compute.mock.calls.length]).toEqual([[[OPENING_TOASTS.keptBack, "overlay.reedit.depth"]], 1]);
    expect(host.result.keptBack()).toBe("overlay.reedit.depth");
    expect(host.result.depthForSave).toBe(undefined);
    expect(written(host)).toBe(null); // there is another picture to write, whatever is done
    host.render({ layers: [{ ...BEHIND, zPosition: 1 }] });
    expect(host.result.keptBack()).toBe(null);
    host.render({ layers: [BEHIND], depth: { cleared: true } });
    expect([host.result.keptBack(), host.result.depthForSave, host.result.lacksDepth]).toEqual([null, null, false]);
  });

  it("cleared as it was saved is cleared again, and never made", async () => {
    const host = await begun({ layers: [BEHIND], depth: { field: FIELD } }); // the photo's own is there already
    expect(host.props.depth).toEqual({ cleared: true });
    expect(compute).not.toHaveBeenCalled();
    expect(written(host)).toEqual(outputOf({ layers: [BEHIND], depthField: null }));
  });

  it("is left as the photo has it where nothing is behind the subject", async () => {
    for (const recipe of [recipeOf(), WITH_DEPTH]) {
      const host = await begun({ recipe, layers: [FRONT], depth: { field: FIELD } });
      expect(host.props.depth).toEqual({ field: FIELD });
      expect(host.result.lacksDepth).toBe(false);
    }
    expect((await begun({ recipe: WITH_DEPTH, layers: [FRONT] })).result.lacksDepth).toBe(false);
    expect(compute).not.toHaveBeenCalled();
  });
});

describe("what is not on this computer", () => {
  it("is said of the fonts it is in, once", async () => {
    env.missing = ["Gone", "Not of this edit"];
    const host = await begun({ doc: { fonts: ["Gone", "Inter"] } });
    host.render();
    await settled();
    expect(toasts).toEqual([[OPENING_TOASTS.fonts, "overlay.reedit.fonts Gone"]]);
  });

  it("is its LUT: nothing is saved while that is on the photo", async () => {
    const recipe = recipeOf({ lut: { ...LUT, state: "missing" } });
    const host = await begun({ recipe, lut: LUT });
    const keptBack = (patch) => host.render({ lut: LUT, library: { luts: [] }, ...patch }).keptBack();
    expect(keptBack()).toBe("overlay.reedit.lutMissing");
    expect(keptBack({ lut: null })).toBe(null);
    expect(keptBack({ lut: { ...LUT, strength: 0 } })).toBe(null);
    expect(keptBack({ lut: { ...LUT, id: "another" } })).toBe(null);
    expect(keptBack({ library: { luts: [LUT] } })).toBe(null); // put back meanwhile
    expect((await begun({ recipe: recipeOf({ lut: { ...LUT, state: "same" } }), lut: LUT })).result.keptBack()).toBe(null);
  });

  it("keeps Overwrite back for as long as a picture that is missing is in it", async () => {
    const host = await begun({ overwriteReason: "missing", doc: { lacks: true } });
    expect(host.result.overwriteReason).toBe("missing");
    expect(host.render({ doc: {} }).overwriteReason).toBe(null);
    expect(host.render({ overwriteReason: "sourceChanged" }).overwriteReason).toBe("sourceChanged");
  });
});
