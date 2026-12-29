import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createInstance, deepFreeze } from "../../../../shared/editDocument.mjs";
import { applyTemplate, frameOf, patchOverride, restoreElement, setHidden, setOverride } from "./frameCommands";
import { TEXT_STYLE_KEYS } from "../textState";
import { changedFieldsOf, changedGroupsOf, changedKeysOf, changesOf, isChanged, RESTORE_GROUPS } from "./overrides";
import { logoPicture } from "./pictures";
import { builtin, framed, openBoard } from "./testing/boardEdit";
import { EXIF, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const instance = (patch) => deepFreeze(createInstance({ id: "frame", component: "c", ...patch }));

describe("which of a template's elements are changed", () => {
  it("are none of an instance as it is put on", () => {
    expect(changedKeysOf(instance())).toEqual([]);
    expect(isChanged(instance(), "model")).toBe(false);
  });

  it("are those with more than the eye and the lock changed", () => {
    const node = instance({ overrides: { model: { fontSize: 90 }, lens: { visible: false, locked: true }, exif: { locked: true, text: "Mine" }, logo: {} } });
    expect(changedKeysOf(node)).toEqual(["model", "exif"]);
    expect(["model", "lens", "exif", "logo", "never"].map((key) => isChanged(node, key))).toEqual([true, false, true, false, false]);
  });

  it("are not those deleted only, nor those detached", () => {
    const node = instance({ overrides: { model: { fontSize: 90 }, lens: { fontSize: 80 } }, hidden: ["exif"], detached: ["lens"] });
    expect(changedKeysOf(node)).toEqual(["model"]);
    expect(isChanged(node, "lens")).toBe(false);
  });

  it("are not the members every object has", () => {
    const node = instance({ overrides: { model: { fontSize: 90 } } });
    expect(isChanged(node, "constructor")).toBe(false);
    expect(isChanged(node, "toString")).toBe(false);
  });

  // As Edited: changed back by hand is still changed; restored is not.
  it("stay changed when a field is changed back, until the element is restored", () => {
    const doc = deepFreeze(applyTemplate(openBoard().doc, builtin("bar-full"), { exif: EXIF["Canon R5"] }));
    const back = deepFreeze(setOverride(setOverride(doc, "model", { fontSize: 90 }), "model", { fontSize: 60.5 }));
    expect(changedKeysOf(frameOf(back))).toEqual(["model"]);
    expect(changedKeysOf(frameOf(restoreElement(patchOverride(back, "model", { locked: true }), "model")))).toEqual([]);
    expect(changedKeysOf(frameOf(setHidden(doc, "model", true)))).toEqual([]);
  });
});

describe("the groups of an element's fields the inspector restores", () => {
  const groupsOf = (field) => Object.keys(RESTORE_GROUPS).filter((group) => RESTORE_GROUPS[group].test(field));

  it("have every field of a text's look in one of them, and no two", () => {
    expect(TEXT_STYLE_KEYS.filter((field) => groupsOf(field).length !== 1)).toEqual([]);
    expect(["strikethrough", "strokeWidth", "fillColor", "gradientTo", "bgGradTo", "strokeGradTo", "bold", "align"].map(groupsOf))
      .toEqual([["decoration"], ["stroke"], ["fill"], ["fill"], ["background"], ["stroke"], ["weight"], ["decoration"]]);
  });

  it("have none of where it is, its angle, its name, its preset, its eye and its lock", () => {
    expect(["place", "rotation", "name", "preset", "visible", "locked"].flatMap(groupsOf)).toEqual([]);
  });

  it("are those of what the tools wrote, in the inspector's order", () => {
    const edit = framed("bar-full")
      .change("frame/model", { glow: true, fontSize: 90, x: 0.4, text: "Mine", strokeEnabled: true, strokeWidth: 4 })
      .change("frame/logo", { outlineWidth: 3, opacity: 40, width: 0.2, ...logoPicture({ variant: "symbol", color: "#ff0000" }) });
    const frame = frameOf(edit.doc);
    expect(changedGroupsOf(frame, "model")).toEqual(["words", "size", "stroke", "glow"]);
    expect(changedFieldsOf(frame, "model", "stroke").sort()).toEqual(["strokeEnabled", "strokeWidth"]);
    expect(changedGroupsOf(frame, "logo")).toEqual(["opacity", "height", "outline", "logo", "logoColor"]);
    expect(changedFieldsOf(frame, "logo", "logo")).toEqual(["source"]);
    expect(changedFieldsOf(frame, "logo", "logoColor")).toEqual(["tint"]);
    expect(changedGroupsOf(frame, "lens")).toEqual([]);
  });

  it("are the colour alone of a logo in another colour, and the logo alone of another one in the template's", () => {
    const changedBy = (fields) => changedGroupsOf(frameOf(framed("bar-full").change("frame/logo", fields).doc), "logo");
    expect(changedBy({ tint: { color: "#ff0000" } })).toEqual(["logoColor"]);
    expect(changedBy({ source: logoPicture({ variant: "symbol" }).source })).toEqual(["logo"]);
  });

  it("have a shape's corners, its number of them and how deep they go in one each", () => {
    expect(["cornerRadius", "sides", "points", "inner"].map(groupsOf)).toEqual([["corner"], ["corners"], ["corners"], ["inner"]]);
  });

  it("are none of one detached", () => {
    const node = instance({ overrides: { model: { fontSize: 90 } }, detached: ["model"] });
    expect([changedGroupsOf(node, "model"), changedFieldsOf(node, "model", "size")]).toEqual([[], []]);
  });
});

describe("what of a template is changed and deleted", () => {
  const KEYS = ["scrim", "model", "lens", "exif", "logo"];

  it("is nothing of an instance as it is put on", () => {
    expect(changesOf(instance(), KEYS)).toEqual({ changed: [], deleted: [] });
  });

  it("is in the template's order, a deleted one not among the changed, nor a key the template has not", () => {
    const node = instance({
      overrides: { logo: { scale: 2 }, model: { fontSize: 90 }, exif: { text: "Mine" }, gone: { fontSize: 1 }, lens: { visible: false } },
      hidden: ["exif", "scrim", "never"],
    });
    expect(changesOf(node, KEYS)).toEqual({ changed: ["model", "logo"], deleted: ["scrim", "exif"] });
  });

  it("is not one detached", () => {
    expect(changesOf(instance({ overrides: { model: { fontSize: 90 } }, detached: ["model"] }), KEYS)).toEqual({ changed: [], deleted: [] });
  });
});
