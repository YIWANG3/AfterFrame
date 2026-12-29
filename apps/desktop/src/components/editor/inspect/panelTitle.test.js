// What a panel is called: what is selected, by its kind, in words both languages have.

import { describe, expect, it } from "vitest";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { SHAPE_KINDS, createGroup } from "../../../../shared/editDocument.mjs";
import { boardOf, photoOf, setBoardChildren } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { TOKEN_SOURCES } from "../doc/frameInfo";
import { newText, newWash } from "../doc/newNodes";
import { openBoard } from "../doc/testing/boardEdit";
import { pictureOf } from "../doc/testing/overPhoto";
import { titleOf } from "./panelTitle";

const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" }));
const doc = setBoardChildren(edit.doc, [...boardOf(edit.doc).children, createGroup({ id: "g", children: [] })]);
const PHOTO = photoOf(doc).id;
const LAYERS = {
  text: newText({ text: "Kyoto" }, { id: "a" }),
  picture: pictureOf({ src: "/s.png", natural: { w: 9, h: 6 }, name: "cat.png" }, {}, { id: "s" }),
  logo: { id: "l", type: "image", source: { kind: "brand-logo" } },
  wash: newWash({}, { id: "w", name: "w" }),
};

// Every word it is given is one both languages have.
function t(key, options) {
  for (const strings of [en, zh]) {
    const found = (name) => name.split(".").reduce((at, part) => at?.[part], strings);
    expect(typeof (found(key) ?? found(`${key}_other`)), key).toBe("string");
  }
  return options ? `${key} ${options.count}` : key;
}
const titleFor = (layer) => titleOf(doc, new Set([layer.id]), layer, t);

describe("a panel's title", () => {
  it("is what is selected by its kind, not by its words or its file", () => {
    expect(Object.fromEntries(Object.entries(LAYERS).map(([kind, layer]) => [kind, titleFor(layer)]))).toEqual({
      text: "insert.text", picture: "layers.names.image", logo: "layers.names.logo", wash: "layers.names.overlay",
    });
    for (const shape of SHAPE_KINDS.filter((kind) => kind !== LAYERS.wash.shape)) expect(titleFor({ id: "shape", type: "shape", shape })).toBe(`shape.${shape}`);
  });

  it("is the photo's, a group's, or how many there are", () => {
    expect([titleOf(doc, new Set([PHOTO]), null, t), titleOf(doc, new Set(["g"]), null, t)]).toEqual(["layers.mainPhoto", "layers.names.group"]);
    expect(titleOf(doc, new Set([PHOTO, "g", "a"]), null, t)).toBe("layers.selected 3");
  });

  // As the frame's panel lists it.
  it("of a text that says something of the photo is what it says, the user's own as a template's", () => {
    for (const [token, bind] of Object.entries(TOKEN_SOURCES)) expect(titleFor({ ...LAYERS.text, bind }), token).toBe(`text.tokens.${token}`);
    const element = edit.seen.find(({ type, id }) => type === "text" && id.startsWith("frame/"));
    expect(titleOf(doc, new Set([element.id]), element, t)).toMatch(/^text\.tokens\./);
    // Typed over, it is of that all the same.
    expect(titleOf(doc, new Set([element.id]), { ...element, text: "Mine", bind: undefined }, t)).toMatch(/^text\.tokens\./);
  });

  it("of a template's picture is a logo's", () => {
    expect(titleFor({ id: "frame/logo", type: "image", element: "logo", source: { kind: "file" } })).toBe("layers.names.logo");
  });
});
