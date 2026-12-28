// The rows of the frame's info: the template's texts and logos and those on the artboard, whatever
// they are in.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { componentFromBuiltin } from "./components";
import { applyTemplate, detachFrame } from "./frameCommands";
import { frameInfoOf } from "./frameInfo";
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
});
