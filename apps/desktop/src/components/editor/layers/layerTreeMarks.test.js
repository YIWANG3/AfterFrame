// The layers panel's "changed" marks (docs/edit-document.md 8.2, U2): on a template's element
// the user changed, and on its instance while one is changed or deleted. Apart from
// layerTree.test.js, which is slow enough as it is.

import { describe, expect, it } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { componentFromBuiltin } from "../doc/components";
import { patchOverride, restoreAll, restoreElement, setHidden } from "../doc/frameCommands";
import { opened } from "../doc/testing/edit";
import { EXIF } from "../doc/testing/todaysFrame";
import { layerTreeOf } from "./layerTree";

// A photo in bar-full, as the editor has one, with `change` made of its document: its rows,
// the instance's open or not.
function rowsOf(change = (doc) => doc, { open = true } = {}) {
  const h = opened();
  h.applyTemplate(componentFromBuiltin({ id: "bar-full" }), { exif: EXIF["Canon R5"] });
  const doc = deepFreeze(change(h.live.doc));
  return layerTreeOf(doc, h.layoutOf(doc), { expanded: new Set(open ? ["frame"] : []) });
}
const changed = (rows) => rows.filter(({ marks }) => marks.changed).map(({ id }) => id);

describe("the changed marks", () => {
  it("are on nothing of a template as it is put on", () => {
    expect(changed(rowsOf())).toEqual([]);
  });

  it("are on an element changed, and on its instance, open or not", () => {
    const sized = (doc) => patchOverride(doc, "model", { fontSize: 90 });
    expect(changed(rowsOf(sized))).toEqual(["frame", "frame/model"]);
    expect(changed(rowsOf(sized, { open: false }))).toEqual(["frame"]);
  });

  it("are not on one whose eye or lock alone is changed", () => {
    expect(changed(rowsOf((doc) => patchOverride(patchOverride(doc, "model", { visible: false }), "lens", { locked: true })))).toEqual([]);
  });

  it("are on the instance while one of its elements is deleted", () => {
    const rows = rowsOf((doc) => setHidden(doc, "model", true));
    expect(changed(rows)).toEqual(["frame"]);
    expect(rows.some(({ id }) => id === "frame/model")).toBe(false);
  });

  it("go once the element is restored, or all of them are", () => {
    const sized = (doc) => setHidden(patchOverride(doc, "model", { fontSize: 90 }), "lens", true);
    expect(changed(rowsOf((doc) => restoreElement(restoreElement(sized(doc), "model"), "lens")))).toEqual([]);
    expect(changed(rowsOf((doc) => restoreAll(sized(doc))))).toEqual([]);
  });
});
