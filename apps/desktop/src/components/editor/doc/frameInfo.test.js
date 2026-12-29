// The rows of the frame's info: the template's texts and logos and those on the artboard, whatever
// they are in.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { applyTemplate, detachFrame } from "./frameCommands";
import { frameInfoOf, withKinds } from "./frameInfo";
import { resolveArtboard } from "./layout";
import { gathered } from "./nodeTree";
import { blankDoc } from "./photoDoc";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const exif = EXIF["Canon R5"];
const env = envOf(exif);
const said = (doc) => frameInfoOf(doc, resolveArtboard(doc, env)).map(({ kind, token, text }) => [kind, token, text]);

describe("the frame's info", () => {
  it.each(["bar-id", "bar-exif", "blur-card"])("is the same once the template %s is detached, its things in a group, and in one more", (id) => {
    const doc = applyTemplate(blankDoc({ s1: { w: 6000, h: 4000 } }), componentFromBuiltin({ id }), { exif });
    const detached = detachFrame(doc, { env, seen: resolveArtboard(doc, env), idOf: (key) => `was-${key}`, groupId: "g" });
    expect(detached).not.toBe(doc);
    const rows = said(doc);
    expect(rows.length).toBeGreaterThan(1);
    expect(said(detached)).toEqual(rows);
    expect(said(gathered(detached, ["g"], createGroup({ id: "outer" })))).toEqual(rows);
  });

  it("says of a template's deleted elements which is a camera's logo: not one of the user's own", () => {
    const logo = (logoRef) => ({ type: "sticker", logoRef, scale: 0.1, x: 0.5, y: 0.5 });
    const template = {
      id: "mine", name: "Mine", kind: "layers", version: 1, canvas: { pad: { top: 0, right: 0, bottom: 0.2, left: 0 } },
      layers: [logo({ source: "personal", id: "sig" }), logo({ source: "brand", make: "Canon" }), { type: "text", text: "Shot on film" }],
    };
    const doc = applyTemplate(blankDoc({ s1: { w: 6000, h: 4000 } }), componentFromUserTemplate(template), { exif });
    expect(withKinds(doc, ["l0", "l1", "l2"].map((key) => ({ key }))).map(({ isLogo }) => isLogo)).toEqual([false, true, false]);
  });
});
