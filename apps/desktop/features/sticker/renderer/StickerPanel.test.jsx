// Detection as the panel runs it: the real panel on react-dom, the picture and
// the main process played by the test.

import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "../../../src/components/editor/render/testing/recordingContext";
import { loadImage } from "../../../src/utils/loadImage";
import { drawOutlinePreview } from "./bakeOutline";
import StickerPanel from "./StickerPanel";

const api = vi.hoisted(() => ({
  stickerDetect: null,
  stickerCleanupScratch: null,
  stickerList: null,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../src/api", () => ({ default: api }));
// What is typed in a field, by its placeholder, and what else it was given.
const fields = vi.hoisted(() => ({}));
const fieldProps = vi.hoisted(() => ({}));
vi.mock("../../../src/ui", async () => ({
  Button: (await vi.importActual("../../../src/ui/Button")).default,
  SliderRow: () => null,
  TextInput: (props) => { fields[props.placeholder] = props.onChange; fieldProps[props.placeholder] = props; return `[${props.placeholder}]`; },
}));
const cutout = vi.hoisted(() => ({ cutoutPixels: null }));
vi.mock("./cutoutLayer", () => ({ cutoutPixels: (...args) => cutout.cutoutPixels(...args) }));
const baking = vi.hoisted(() => ({ bakeOutline: null }));
vi.mock("./bakeOutline", async (original) => ({ ...(await original()), bakeOutline: (...args) => baking.bakeOutline(...args) }));
// What the outline's colour picker was last given.
const picker = vi.hoisted(() => ({ props: null }));
vi.mock("../../../src/components/collage/ColorPickerPopover", () => ({ default: (props) => { picker.props = props; return null; } }));
vi.mock("../../../src/hooks/usePref", () => ({ usePref: (key, fallback) => [fallback, () => {}] }));

// Just enough of a document for react-dom to build the panel in, and to read it
// back from.
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {}, childNodes: [], data: "" });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }

  addEventListener() {}
  removeEventListener() {}
  appendChild(child) { this.insertBefore(child, null); }
  insertBefore(child, before) {
    this.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, child);
  }

  removeChild(child) { this.childNodes = this.childNodes.filter((node) => node !== child); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  set textContent(text) { this.childNodes = text ? [{ nodeType: 3, data: text }] : []; }
}
function stubDocument() {
  const document = { nodeType: 9, addEventListener: () => {}, removeEventListener: () => {} };
  Object.assign(document, {
    createElement: (tag) => new FakeNode(tag.toUpperCase(), document),
    createElementNS: (ns, tag) => new FakeNode(tag, document),
    createTextNode: (data) => ({ nodeType: 3, data, set nodeValue(text) { this.data = text; } }),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, addEventListener: () => {}, removeEventListener: () => {}, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return document;
}

const textOf = (node) => (node.nodeType === 3 ? node.data : node.childNodes.map(textOf).join(""));
const all = (node) => (node.nodeType === 3 ? [] : [node, ...node.childNodes.flatMap(all)]);
const propsOf = (node) => node[Object.keys(node).find((key) => key.startsWith("__reactProps$"))];

let container;
let root;
let toasts;
const renderInput = vi.fn();
const panel = (props) => (
  <StickerPanel
    sourcePath="/photos/cat.heic"
    sourceLabel="cat.heic"
    pushToast={(toast) => toasts.push(toast)}
    region={null}
    onClearRegion={() => {}}
    renderInput={renderInput}
    cropped={false}
    ready
    {...props}
  />
);
const show = (props) => act(async () => root.render(panel(props)));
const hide = () => act(async () => root.render(null));
const detectButton = () => all(container).find((node) => node.nodeName === "BUTTON" && textOf(node).includes("detectSubjects"));
const buttonOf = (label) => all(container).find((node) => node.nodeName === "BUTTON" && textOf(node) === label);
// Not waited for: a detection may take until the test says so.
const detect = () => act(async () => { propsOf(detectButton()).onClick(); });
const shown = () => textOf(container);

// A step that takes until the test says so.
function waiting() {
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  return { promise, ...settle };
}

const PNG = new ArrayBuffer(16);
const FOUND = { scratchDir: "/tmp/afterframe-sticker-1", sourceWidth: 64, sourceHeight: 64, instances: [{ index: 1, filename: "instance_0.png", absolutePath: "/tmp/afterframe-sticker-1/instance_0.png", width: 9, height: 9 }] };

beforeEach(() => {
  const document = stubDocument();
  container = new FakeNode("DIV", document);
  toasts = [];
  renderInput.mockReset().mockImplementation(async () => ({ pngBytes: PNG, width: 64, height: 64 }));
  api.stickerDetect = vi.fn(async () => FOUND);
  api.stickerCleanupScratch = vi.fn(async () => true);
  api.stickerList = vi.fn(async () => []);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("detecting subjects", () => {
  it("sends the picture the hook drew, and nothing of the file", async () => {
    await show();
    await detect();
    expect(api.stickerDetect.mock.calls).toEqual([[{ pngBytes: PNG }]]);
    expect(shown()).toContain("detected");
    expect(shown()).toContain("saveSticker");
  });

  // In dev each effect is run, undone and run again.
  it("goes through in StrictMode", async () => {
    await act(async () => root.render(<StrictMode>{panel()}</StrictMode>));
    await detect();
    expect(api.stickerDetect).toHaveBeenCalledTimes(1);
    expect(shown()).toContain("saveSticker");
    expect(api.stickerCleanupScratch).not.toHaveBeenCalled();
  });

  it("draws it when the button is clicked, with the tool as it is then", async () => {
    const before = vi.fn();
    await show({ renderInput: before });
    await show(); // the selection changed, say
    await detect();
    expect(before).not.toHaveBeenCalled();
    expect(renderInput).toHaveBeenCalledTimes(1);
  });

  it("waits for the photo: until it is there the button is off", async () => {
    await show({ ready: false });
    expect(detectButton().attributes).toHaveProperty("disabled");
    await detect();
    expect(renderInput).not.toHaveBeenCalled();
    await show({ ready: true });
    expect(detectButton().attributes).not.toHaveProperty("disabled");
  });

  it("says in the user's language that the area is too small, and asks the main process nothing", async () => {
    renderInput.mockImplementation(async () => ({ tooSmall: true }));
    await show();
    await detect();
    expect(shown()).toContain("tooSmall");
    expect(api.stickerDetect).not.toHaveBeenCalled();
    expect(detectButton()).toBeTruthy(); // ready for another go
    renderInput.mockImplementation(async () => ({ pngBytes: PNG }));
    await detect();
    expect(shown()).not.toContain("tooSmall");
    expect(api.stickerDetect).toHaveBeenCalledTimes(1);
  });

  it("shows what went wrong when the picture cannot be made", async () => {
    renderInput.mockImplementation(async () => { throw new Error("Failed to encode canvas"); });
    await show();
    await detect();
    expect(shown()).toContain("Failed to encode canvas");
    expect(detectButton()).toBeTruthy();
    expect(api.stickerDetect).not.toHaveBeenCalled();
  });

  it("says so when nothing was found", async () => {
    api.stickerDetect = vi.fn(async () => ({ ...FOUND, instances: [] }));
    await show();
    await detect();
    expect(toasts).toMatchObject([{ title: "noSubjectTitle" }]);
    expect(detectButton()).toBeTruthy();
  });

  it("removes the folder of a detection that found nothing before the next one starts", async () => {
    const NEXT = "/tmp/afterframe-sticker-2";
    api.stickerDetect = vi.fn(async () => ({ ...FOUND, instances: [] }));
    await show();
    await detect();
    expect(api.stickerCleanupScratch).not.toHaveBeenCalled();
    api.stickerDetect.mockImplementation(async () => ({ ...FOUND, scratchDir: NEXT, instances: [] }));
    await detect();
    expect(api.stickerDetect).toHaveBeenCalledTimes(2);
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
    expect(api.stickerCleanupScratch.mock.invocationCallOrder[0]).toBeLessThan(api.stickerDetect.mock.invocationCallOrder[1]);
    await hide();
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir], [NEXT]]); // each once
  });
});

describe("leaving the panel during a detection", () => {
  it("while the picture is drawn: the main process is not asked", async () => {
    const drawing = waiting();
    renderInput.mockImplementation(() => drawing.promise);
    await show();
    await detect();
    expect(shown()).toContain("detecting");
    await hide();
    await act(async () => drawing.resolve({ pngBytes: PNG }));
    expect(api.stickerDetect).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it("while it is looked at: the scratch folder that comes back is removed", async () => {
    const looking = waiting();
    api.stickerDetect = vi.fn(() => looking.promise);
    await show();
    await detect();
    await hide();
    expect(api.stickerCleanupScratch).not.toHaveBeenCalled();
    await act(async () => looking.resolve({ ...FOUND, instances: [] }));
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
    expect(toasts).toEqual([]);
  });

  it("with the result on screen: its folder is removed, once", async () => {
    await show();
    await detect();
    await hide();
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
  });
});

describe("putting a found subject on the photo", () => {
  const LUT = { id: "teal", strength: 0.6 };
  const CUT = { dataUrl: "data:image/png;base64,AQID", natural: { w: 9, h: 9 }, anchor: { u: 0.4, v: 0.5 }, scale: 0.2 };
  const LOOKED_AT = { source: { name: "the photo" }, geometry: { angle: 2 }, plan: { ops: [] } };
  const TWO = { ...FOUND, instances: [...FOUND.instances, { index: 2, absolutePath: "/tmp/afterframe-sticker-1/instance_1.png", width: 5, height: 5 }] };
  const grader = ({ id, strength }) => `${id} at ${strength}`;
  let onPlace;
  let props;
  beforeEach(() => {
    renderInput.mockImplementation(async () => ({ pngBytes: PNG, ...LOOKED_AT }));
    cutout.cutoutPixels = vi.fn(async () => CUT);
    onPlace = vi.fn();
    props = { onPlace, grader, lut: LUT, picture: 1 };
  });

  const placeButton = () => all(container).find((node) => node.attributes["data-testid"] === "place-cutout");
  const place = () => act(async () => { propsOf(placeButton()).onClick(); });
  const isOff = (button) => "disabled" in button.attributes;

  it("gives what was cut of the one that is chosen, graded by the photo's LUT, under its name, and leaves the library alone", async () => {
    api.stickerDetect = vi.fn(async () => TWO);
    api.stickerSave = vi.fn();
    await show(props);
    await detect();
    const cells = all(all(container).find((node) => node.attributes["data-testid"] === "detected-sticker-grid")).filter((node) => node.nodeName === "BUTTON");
    await act(async () => propsOf(cells[1]).onClick());
    await act(async () => fields.stickerName(" tabby "));
    await place();
    expect(cutout.cutoutPixels.mock.calls).toEqual([[{ ...LOOKED_AT, instance: TWO.instances[1], grade: "teal at 0.6" }]]);
    expect(onPlace.mock.calls).toEqual([[{ ...CUT, name: "tabby" }]]);
    expect(api.stickerSave).not.toHaveBeenCalled();
  });

  // The outline is the library's sticker's alone, and so is the name the field is filled with.
  it("is by what was found, before what the sticker of the library is made of", async () => {
    await show(props);
    await detect();
    const order = ["detected", "placeOnPhoto", "saveAsSticker", "[stickerName]", "saveSticker"].map((word) => shown().indexOf(word));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const preview = all(container).findIndex((node) => "data-outline-preview" in node.attributes);
    const at = (button) => all(container).indexOf(button);
    expect(at(placeButton())).toBeLessThan(preview);
    expect(preview).toBeLessThan(at(buttonOf("saveSticker")));
  });

  it("calls it a cut-out, until it is given a name: the field's own is the library's", async () => {
    api.stickerDetect = vi.fn(async () => TWO);
    await show(props);
    await detect();
    const cells = all(all(container).find((node) => node.attributes["data-testid"] === "detected-sticker-grid")).filter((node) => node.nodeName === "BUTTON");
    const choose = (index) => act(async () => propsOf(cells[index]).onClick());
    await place();
    await choose(1);
    await place();
    await act(async () => fields.stickerName("tabby"));
    await choose(0);
    await place();
    expect(onPlace.mock.calls.map(([{ name }]) => name)).toEqual(["cutoutName", "cutoutName", "tabby"]);
    await act(async () => fields.stickerName(" "));
    await place();
    expect(onPlace.mock.lastCall[0].name).toBe("cutoutName");
  });

  it("says it is at it, and does nothing else meanwhile", async () => {
    const cutting = waiting();
    cutout.cutoutPixels = vi.fn(() => cutting.promise);
    await show(props);
    await detect();
    const button = placeButton();
    expect(textOf(button)).toBe("placeOnPhoto");
    await place();
    expect(textOf(button)).toBe("placing");
    // From the keys the focus is on it, and stays: it is off by its aria-disabled alone.
    expect(button.attributes).toMatchObject({ "aria-disabled": "true" });
    expect(isOff(button)).toBe(false);
    expect(isOff(buttonOf("saveSticker"))).toBe(true);
    expect(isOff(all(container).find((node) => node.attributes.title === "startOver"))).toBe(true);
    await place();
    expect(cutout.cutoutPixels).toHaveBeenCalledTimes(1);
    await act(async () => cutting.resolve(CUT));
    expect(onPlace).toHaveBeenCalledTimes(1);
  });

  it("is cut again where the photo's LUT was undone meanwhile", async () => {
    const [first, second] = [waiting(), waiting()];
    cutout.cutoutPixels = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await show(props);
    await detect();
    await place();
    await show({ ...props, lut: { ...LUT } }); // the same one
    await show({ ...props, lut: { ...LUT, strength: 1 } });
    await act(async () => first.resolve({ ...CUT, dataUrl: "data:before" }));
    expect(onPlace).not.toHaveBeenCalled();
    await act(async () => second.resolve(CUT));
    expect(cutout.cutoutPixels.mock.calls.map(([{ grade }]) => grade)).toEqual(["teal at 0.6", "teal at 1"]);
    expect(onPlace.mock.calls).toEqual([[{ ...CUT, name: "cutoutName" }]]);
  });

  it("has the name it was given meanwhile, and goes to the editor as it is by then", async () => {
    const cutting = waiting();
    cutout.cutoutPixels = vi.fn(() => cutting.promise);
    const before = vi.fn();
    await show({ ...props, onPlace: before });
    await detect();
    await place();
    await act(async () => fields.stickerName("tabby"));
    await show(props);
    await act(async () => cutting.resolve(CUT));
    expect(before).not.toHaveBeenCalled();
    expect(onPlace.mock.calls).toEqual([[{ ...CUT, name: "tabby" }]]);
  });

  it("says that it could not, and can be asked again", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    cutout.cutoutPixels = vi.fn().mockRejectedValueOnce(new Error("no table"));
    await show(props);
    await detect();
    await place();
    expect(shown()).toContain("placeFailed");
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
    expect(onPlace).not.toHaveBeenCalled();
    cutout.cutoutPixels = vi.fn(async () => CUT);
    await place();
    expect(shown()).not.toContain("placeFailed");
    expect(onPlace).toHaveBeenCalledTimes(1);
  });

  // The tool left, or its photo another one: `after` is what is on screen by then.
  const ends = {
    "the tool was left": () => hide(),
    "it is another picture": () => show({ ...props, picture: 2 }),
  };
  for (const [what, end] of Object.entries(ends)) {
    it(`does nothing once ${what}, whether it could be cut or not`, async () => {
      for (const how of ["resolve", "reject"]) {
        const said = vi.spyOn(console, "error").mockImplementation(() => {});
        const cutting = waiting();
        cutout.cutoutPixels = vi.fn(() => cutting.promise);
        await show(props);
        await detect();
        await place();
        await end();
        await act(async () => cutting[how](how === "resolve" ? CUT : new Error("the PNG is gone")));
        expect(onPlace).not.toHaveBeenCalled();
        expect(shown()).not.toContain("placeFailed");
        expect(said).not.toHaveBeenCalled();
        said.mockRestore();
        await hide();
      }
    });
  }
});

// Outside act(), as in the app: an effect is undone a task after the render that did it, and
// the pixels can come in between.
it("does nothing where the pixels come just as the panel goes", async () => {
  const cutting = waiting();
  cutout.cutoutPixels = () => cutting.promise;
  const onPlace = vi.fn();
  await show({ onPlace, grader: () => null, lut: null });
  await detect();
  await act(async () => { propsOf(all(container).find((node) => node.attributes["data-testid"] === "place-cutout")).onClick(); });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  await new Promise((resolve) => {
    const Gone = () => {
      useLayoutEffect(() => {
        cutting.resolve({});
        setTimeout(resolve, 20);
      }, []);
      return null;
    };
    root.render(<Gone />);
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  expect(onPlace).not.toHaveBeenCalled();
});

describe("saving a found subject", () => {
  const ENTRY = { id: "s1", sourceLabel: "cat" };
  const BAKED = { bytes: PNG, width: 25, height: 25 };
  const save = () => act(async () => { propsOf(buttonOf("saveSticker")).onClick(); });
  beforeEach(() => {
    baking.bakeOutline = vi.fn(async () => BAKED);
    api.stickerSave = vi.fn(async () => ENTRY);
  });

  it("says that it is in the library, and is ready for the next", async () => {
    await show();
    await detect();
    await save();
    expect(toasts).toMatchObject([{ title: "savedTitle", message: "cat" }]);
    expect([shown().includes("detectSubjects"), shown().includes("saveSticker")]).toEqual([true, false]);
  });

  it("goes on where the photo is turned back, or the tool left, meanwhile: its folder stays until it is over", async () => {
    for (const end of [() => show({ picture: 2 }), hide]) {
      const reading = waiting();
      baking.bakeOutline = vi.fn(() => reading.promise);
      api.stickerCleanupScratch.mockClear();
      toasts = [];
      await show({ picture: 1 });
      await detect();
      await save();
      await end();
      expect(api.stickerCleanupScratch).not.toHaveBeenCalled();
      await act(async () => reading.resolve(BAKED));
      expect(api.stickerSave).toHaveBeenLastCalledWith(expect.objectContaining({ ...BAKED, name: "cat", instanceIndex: 1 }));
      expect(toasts).toMatchObject([{ title: "savedTitle" }]);
      expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
      await hide();
      expect(api.stickerCleanupScratch).toHaveBeenCalledTimes(1);
    }
    expect(api.stickerSave).toHaveBeenCalledTimes(2);
  });

  it("says what went wrong, in the panel, where it can be tried again, or where that is gone all the same", async () => {
    api.stickerSave = vi.fn().mockRejectedValueOnce(new Error("disk full"));
    await show();
    await detect();
    await save();
    expect(shown()).toContain("disk full");
    expect(api.stickerCleanupScratch).not.toHaveBeenCalled();
    const writing = waiting();
    api.stickerSave = vi.fn(() => writing.promise);
    await save();
    await hide();
    await act(async () => writing.reject(new Error("still full")));
    expect(toasts).toMatchObject([{ title: "saveFailed", message: "still full" }]);
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
  });
});

describe("another picture", () => {
  it("lets go of what was found in the one before, and of its folder, and detects anew", async () => {
    await show({ picture: 1 });
    await detect();
    await show({ picture: 1, cropped: true }); // another crop box is the same picture
    expect(shown()).toContain("detected");
    await show({ picture: 2 });
    expect(shown()).not.toContain("detected");
    expect(detectButton()).toBeTruthy();
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
    await detect();
    expect(shown()).toContain("detected");
  });

  it("is not looked at by a detection of the one before that comes back late", async () => {
    const looking = waiting();
    api.stickerDetect = vi.fn(() => looking.promise);
    await show({ picture: 1 });
    await detect();
    await show({ picture: 2 });
    await act(async () => looking.resolve(FOUND));
    expect(shown()).not.toContain("detected");
    expect(api.stickerCleanupScratch.mock.calls).toEqual([[FOUND.scratchDir]]);
  });
});

describe("what the caption says will be looked at", () => {
  it("is the whole image, the cropped photo, or the selection with its size", async () => {
    await show();
    expect(shown()).toContain("detectsFull");
    await show({ cropped: true });
    expect(shown()).toContain("detectsCrop");
    expect(shown()).not.toContain("detectsFull");
    await show({ cropped: true, region: { cx: 0.5, cy: 0.4, w: 0.254, h: 0.1 } });
    expect(shown()).toContain("limitedToSelection");
    expect(shown()).toContain("25% × 10%");
    expect(shown()).not.toContain("detectsCrop");
  });
});

it("says of a picture that is gone that it could not be read", async () => {
  vi.stubGlobal("Image", class { set src(_) { this.onerror({ type: "error" }); } });
  await expect(loadImage("media:///tmp/gone.png")).rejects.toThrow("The picture could not be read: gone.png");
});

// What will be saved, with the outline as thick against the picture as it will be in the
// file (bakeOutline): no filter of its own.
describe("the outline's preview", () => {
  it("is of a colour whose picker has no opacity to change: the outline is opaque", async () => {
    await show();
    await detect();
    await act(async () => propsOf(all(container).find((node) => node.attributes.title === "pickColor")).onClick());
    expect(picker.props).toMatchObject({ color: "#ffffff", showOpacity: false });
  });

  it("is a canvas", async () => {
    await show();
    await detect();
    const preview = all(container).filter((node) => node.attributes["data-outline-preview"] !== undefined);
    expect(preview.map((node) => node.nodeName)).toEqual(["CANVAS"]);
    expect(all(container).filter((node) => /^(filter|feMorphology)$/.test(node.nodeName)).length).toBe(0);
  });

  it("is the file made to fit the box at the screen's pixels: the outline as wide against the picture", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const canvas = r.document.createElement("canvas");
    drawOutlinePreview(canvas, r.picture("cut", 100, 50), { width: 8, color: "#00ff00", side: 200, dpr: 2 });
    // The file is 124 × 74 (12 of room a side); 400 px wide, it is 400 / 124 times that.
    const k = 400 / 124;
    expect([canvas.width, canvas.height]).toEqual([400, 400]);
    const stamps = r.log.filter(([on, method]) => on === "c1.ctx" && method === "drawImage");
    expect(stamps).toHaveLength(24);
    for (const [, , , x, y, w, h] of stamps) {
      expect(Math.hypot(x - (400 - 100 * k) / 2, y - (400 - 50 * k) / 2)).toBeCloseTo(8 * k, 9);
      expect([w, h]).toEqual([100 * k, 50 * k]);
    }
    expect(r.log.filter(([on, method]) => on === "c0.ctx" && method === "drawImage").map((call) => call.slice(2))).toEqual([
      ["c1", 0, 0],
      ["cut", (400 - 100 * k) / 2, (400 - 50 * k) / 2, 100 * k, 50 * k],
    ]);
    expect(r.log).toContainEqual(["c1.ctx", "fillStyle", "#00ff00"]);
  });
});

describe("the library under it", () => {
  const DISC = { id: "a", name: "Red disc", path: "/s/a.png" };
  const stickers = () => all(container).filter((node) => node.attributes["data-testid"] === "sticker-item");

  it("is there with nothing found yet, and gives the sticker pressed on", async () => {
    api.stickerList = vi.fn(async () => [DISC]);
    const onPick = vi.fn();
    await show({ onPick });
    expect(detectButton()).toBeDefined();
    expect(stickers().map((node) => node.attributes["aria-label"])).toEqual(["Red disc"]);
    await act(async () => propsOf(stickers()[0]).onClick());
    expect(onPick.mock.calls).toEqual([[DISC]]);
  });

  it("is read again once a sticker is saved to it", async () => {
    const saved = [];
    api.stickerList = vi.fn(async () => [...saved]);
    api.stickerSave = vi.fn(async () => { saved.push(DISC); return DISC; });
    baking.bakeOutline = vi.fn(async () => ({ bytes: PNG, width: 9, height: 9 }));
    await show();
    await detect();
    expect([stickers().length, api.stickerList.mock.calls.length]).toEqual([0, 1]);
    await act(async () => propsOf(buttonOf("saveSticker")).onClick());
    expect([stickers().length, api.stickerList.mock.calls.length]).toEqual([1, 2]);
    expect(toasts).toEqual([expect.objectContaining({ title: "savedTitle" })]);
  });

  it("Escape in its search is the panel's way back", async () => {
    const onBack = vi.fn();
    await show({ onBack });
    fieldProps.search.onKeyDown({ key: "Escape", repeat: false, nativeEvent: { isComposing: false }, preventDefault() {} });
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

it("a sticker is saved with no outline until one is asked for", async () => {
  baking.bakeOutline = vi.fn(async () => ({ bytes: PNG, width: 9, height: 9 }));
  api.stickerSave = vi.fn(async () => ({ id: "a" }));
  await show();
  await detect();
  await act(async () => propsOf(buttonOf("saveSticker")).onClick());
  expect(baking.bakeOutline.mock.lastCall[1]).toMatchObject({ width: 0 });
  expect(api.stickerSave.mock.lastCall[0]).toMatchObject({ outlineWidth: 0 });
});
