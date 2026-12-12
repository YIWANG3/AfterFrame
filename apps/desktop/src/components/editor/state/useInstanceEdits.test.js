// What the editor does to a template's elements (useInstanceEdits): what the Frame panel says
// is changed and deleted, what an inspector offers of one, and the steps restore and detach.

import { describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { hookHost } from "../../../testing/hookHost";
import { BASE_STATE } from "./editorStateModel";
import { boardOf, setBoardChildren } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { frameOf, patchOverride, setHidden } from "../doc/frameCommands";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { detachedIdOf, keyOfElement, useInstanceEdits } from "./useInstanceEdits";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };

// A photo in `template`, as the editor has one, with `change` made of its document; the
// hook over it, and what it asked of the editor.
function edits(template = "bar-full", change = (doc) => doc, { env = ENV } = {}) {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  h.command((doc) => change(doc));
  const asked = { framed: 0, selected: [] };
  const doc = deepFreeze(h.live.doc);
  const api = hookHost(useInstanceEdits, {
    doc, layout: h.layoutOf(doc), editRef: { current: h.live }, envRef: { current: env }, blobs: h.blobs,
    command: (make) => h.command(make),
    changeFrame: (run) => { asked.framed += 1; run(); },
    setSelectedIds: (ids) => asked.selected.push([...ids]),
    t: (key) => key,
  }).tree;
  return { h, api, asked };
}

describe("what of the template is changed", () => {
  it("is nothing as it is put on, nor without a template", () => {
    expect(edits().api).toMatchObject({ changed: 0, removed: [] });
    expect(edits("bar-full", (doc) => setBoardChildren(doc, boardOf(doc).children.filter(({ type }) => type !== "instance"))).api)
      .toMatchObject({ changed: 0, removed: [] });
  });

  it("counts those changed and names those deleted, as their rows were", () => {
    const { api } = edits("bar-full", (doc) => setHidden(patchOverride(patchOverride(doc, "model", { fontSize: 90 }), "lens", { visible: false }), "exif", true));
    expect(api.changed).toBe(1);
    expect(api.removed.map(({ key }) => key)).toEqual(["exif"]);
    expect(api.removed[0].label).toEqual(expect.any(String));
  });
});

describe("an element in the inspector", () => {
  it("is a template's only: what else is selected has nothing to restore or detach", () => {
    const { api } = edits();
    expect(["photo", "artboard", "frame", "frame/never"].map(api.elementOf)).toEqual([null, null, null, null]);
    expect(api.elementOf("frame/model")).toEqual({ restorable: false, detach: { ok: true, reason: null } });
  });

  it("can be restored once changed, and says why one can't be detached", () => {
    expect(edits("bar-full", (doc) => patchOverride(doc, "model", { fontSize: 90 })).api.elementOf("frame/model").restorable).toBe(true);
    expect(edits("overlay-exif").api.elementOf("frame/scrim").detach).toEqual({ ok: false, reason: "scrim" });
  });
});

describe("the steps", () => {
  it("restore one element, and all of them, each one step of the frame's", () => {
    const changed = (doc) => setHidden(patchOverride(doc, "model", { fontSize: 90 }), "exif", true);
    const one = edits("bar-full", changed);
    const at = one.h.index;
    one.api.restore("model");
    expect([one.h.index, one.asked.framed, Object.hasOwn(frameOf(one.h.live.doc).overrides, "model")]).toEqual([at + 1, 1, false]);
    expect(frameOf(one.h.live.doc).hidden).toEqual(["exif"]);
    const all = edits("bar-full", changed);
    all.api.restoreAll();
    expect([all.h.index, frameOf(all.h.live.doc).overrides, frameOf(all.h.live.doc).hidden]).toEqual([at + 1, {}, []]);
  });

  it("detach an element as a node of its own, one step, and select it", () => {
    const { h, api, asked } = edits();
    const at = h.index;
    expect(api.detach("model")).toBe(true);
    expect(h.index).toBe(at + 1);
    expect(frameOf(h.live.doc).detached).toEqual(["model"]);
    expect(boardOf(h.live.doc).children.some(({ id }) => id === "detached-model")).toBe(true);
    expect(asked.selected).toEqual([["detached-model"]]);
  });

  it("detach nothing that can't be, nor before the artboard is laid out", () => {
    for (const [{ h, api, asked }, key] of [[edits("overlay-exif"), "scrim"], [edits("bar-full", undefined, { env: null }), "model"]]) {
      const at = h.index;
      expect(api.detach(key)).toBe(false);
      expect([h.index, asked.framed, asked.selected]).toEqual([at, 0, []]);
    }
  });
});

describe("the ids", () => {
  it("of an element is its key", () => {
    expect(keyOfElement("frame/model")).toBe("model");
  });

  it("of one detached is one of its own", () => {
    const { h, api } = edits();
    expect(detachedIdOf(h.live.doc, "model")).toBe("detached-model");
    api.detach("model");
    expect(detachedIdOf(h.live.doc, "model")).toBe("detached-model-2");
  });
});
