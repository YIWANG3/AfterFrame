import { describe, expect, it } from "vitest";
import fixture from "../../../../shared/fixtures/edit-document.json";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import versions from "../fixtures/frameTemplates.json";
import { FRAME_TEMPLATES, MOCKUP_TEMPLATE_ID } from "../frameTemplates";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { withMockupFor } from "../render/mockupRender";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { componentFromBuiltin, componentFromUserTemplate, componentId, templateOfComponent } from "./components";
import { photoDoc } from "./photoDoc";

const copy = (value) => JSON.parse(JSON.stringify(value));
const isFrozen = (value) => value === null || typeof value !== "object" || (Object.isFrozen(value) && Object.values(value).every(isFrozen));

const docOf = (...components) => ({
  ...photoDoc({ s1: { w: 3000, h: 2000 }, photo: {} }),
  components: Object.fromEntries(components.map((component) => [componentId(component.def), component])),
});
const problems = (...components) => validateDoc(docOf(...components), { forWrite: true });

const userTemplate = () => templateFromLayers({
  id: "user:7f0e", name: "Mine",
  layers: [
    { ...createDefaultLayer("grotesk"), id: "a", text: "SONY ILCE-7CM2", x: 0.2, y: 1.06, fontSize: 40, tokenSource: { content: "{camera_model}" }, fromPreset: true, presetId: "bar-id", presetKey: "model" },
    { ...createDefaultLayer("grotesk"), id: "b", text: "35mm", x: 0.8, y: 1.06, fontSize: 24, tokenSource: { exif: { fields: ["focal"], labeled: false } } },
    { ...createStickerLayer("data:logo", 900, 300), id: "c", x: 0.5, y: 1.06, scale: 0.1, logoRef: { variant: null, kind: "wordmark", strict: false, color: null } },
    { ...createOverlayLayer({ overlayType: "gradient" }), id: "d" },
  ],
  geom: outputGeometry({ fullW: 3000, fullH: 2000, pad: { bottom: 0.2 } }),
  pad: { bottom: 0.2 }, bg: { type: "solid", color: "#ffffff" }, aspect: "4:5", photo: { radius: 0.02 },
  measure: (text, { fontPx }) => text.length * fontPx * 0.5,
}).template;

describe("a built-in template as a component", () => {
  it.each(FRAME_TEMPLATES.map((tpl) => [tpl.id, tpl]))("%s", (id, tpl) => {
    const component = componentFromBuiltin({ id });
    expect(component).toEqual({ id, version: tpl.version, name: tpl.name, origin: "builtin", format: "frame-builtin@1", def: tpl });
    expect(componentId(tpl)).toBe(`builtin:${id}@${tpl.version}`);
    expect(isFrozen(component)).toBe(true);
    expect(copy(component)).toEqual(component);
  });

  it("can all be in a document", () => {
    expect(problems(...FRAME_TEMPLATES.map(componentFromBuiltin))).toEqual([]);
  });

  it("is a copy: the table stays as it is, and can be changed", () => {
    const [tpl] = FRAME_TEMPLATES;
    const before = copy(tpl);
    const component = componentFromBuiltin(tpl);
    expect(component.def).not.toBe(tpl);
    expect(() => { component.def.elements.push({}); }).toThrow(TypeError);
    expect(() => { component.def.canvas.pad.bottom = 1; }).toThrow(TypeError);
    templateOfComponent(component).canvas.pad.bottom = 1;
    expect(tpl).toEqual(before);
    expect(component.def).toEqual(before);
    expect(Object.isFrozen(tpl)).toBe(false);
    expect(Object.isFrozen(tpl.elements[0])).toBe(false);
  });

  it("is the template as the table has it, not as it was prepared for one photo", () => {
    const tpl = FRAME_TEMPLATES.find((item) => item.id === MOCKUP_TEMPLATE_ID);
    const noCamera = withMockupFor({ ...tpl, canvas: { ...tpl.canvas, mockup: { ...tpl.canvas.mockup, id: "none-such" } } }, {}, 3000, 2000);
    expect(noCamera.elements).not.toEqual(tpl.elements);
    expect(componentFromBuiltin(noCamera).def).toEqual(tpl);
  });

  it("is in the example document as its version is in the table's list of them", () => {
    const { id, version, name, origin, format, def: { version: _version, elements, ...def } } = fixture.framed.components["builtin:bar-id@1"];
    expect({ id, version, name, origin, format }).toEqual({ id: "bar-id", version: 1, name: def.name, origin: "builtin", format: "frame-builtin@1" });
    expect({ ...def, elements: elements.map(({ key: _key, ...element }) => element) }).toEqual(versions["bar-id@1"]);
  });

  it("is only of a template there is", () => {
    expect(() => componentFromBuiltin({ id: "gone" })).toThrow(RangeError);
  });
});

describe("a user template as a component", () => {
  it("comes back as it was saved", () => {
    const tpl = userTemplate();
    const before = copy(tpl);
    const component = componentFromUserTemplate(tpl);
    expect(component).toMatchObject({ id: "user:7f0e", version: 1, name: "Mine", origin: "user", format: "frame-user@1" });
    expect(componentId(tpl)).toBe("user:7f0e@1");
    expect(templateOfComponent(component)).toEqual(before);
    expect(templateOfComponent(copy(component))).toEqual(before);
    expect(isFrozen(component)).toBe(true);
    expect(problems(component)).toEqual([]);
  });

  it("does not change with the template it was made from", () => {
    const tpl = userTemplate();
    const component = componentFromUserTemplate(tpl);
    const before = copy(component);
    tpl.canvas.pad.bottom = 9;
    tpl.layers.length = 0;
    expect(component).toEqual(before);
  });
});
