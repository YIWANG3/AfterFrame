// The editor a text is typed in on the stage (R5's C5, its plan 4.3): rendered again as the
// text's layout changes, it keeps the words typed in it and takes the new layout; it shows
// none of the text's look (the layer canvas draws the words); and, put up with the stage's
// layer canvas and its compositor as the editor wires them (EditorOverlay), the words typed
// are drawn as they are typed and written as one step as it loses the focus, under
// StrictMode too. React renders into a small stand-in of the page: what the editor needs of
// it (its words written and read, focus, a selection), events are its handlers called.

import { act, StrictMode, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "./render/testing/recordingContext";
import { createLayerCompositor } from "./render/layerCompositor";
import { LayerCanvas } from "./components/PlanCanvas";
import TextCanvas from "./TextCanvas";

const HTML = "http://www.w3.org/1999/xhtml";
const ACCENT = "rgb(210, 160, 90)";

class FakeText {
  constructor(data) {
    Object.assign(this, { nodeType: 3, nodeName: "#text", data: String(data), parentNode: null });
  }
  get nodeValue() { return this.data; }
  set nodeValue(v) { this.data = String(v); }
  get textContent() { return this.data; }
}
const element = (tag, document) => ({
  nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, namespaceURI: HTML, style: {}, attributes: {},
  childNodes: [], parentNode: null, writes: [],
});
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, element(tag, document));
  }
  get parentElement() { return this.parentNode; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  appendChild(child) {
    child.parentNode?.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, before) {
    child.parentNode?.removeChild(child);
    const at = this.childNodes.indexOf(before);
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener() {}
  removeEventListener() {}
  focus() { this.ownerDocument.activeElement = this; }
  blur() {}
  getBoundingClientRect() { return { left: 0, top: 0, x: 0, y: 0, width: 120, height: 40 }; }
  // The words written in, each time (the editor's: once, as it is put up).
  set textContent(value) {
    this.writes.push(String(value));
    this.childNodes = value ? [Object.assign(new FakeText(value), { parentNode: this })] : [];
  }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
}

let r;
function stubPage() {
  r = recorder();
  const document = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  document.fonts = { addEventListener() {}, removeEventListener() {}, forEach() {} };
  // A canvas the recorder's (its size and drawing written down), and a node.
  document.createElement = (tag) => (tag === "canvas"
    ? Object.assign(Object.setPrototypeOf(r.document.createElement("canvas"), FakeNode.prototype), element("CANVAS", document))
    : new FakeNode(tag.toUpperCase(), document));
  document.createTextNode = (data) => new FakeText(data);
  document.createRange = () => ({ selectNodeContents() {} });
  document.body = new FakeNode("BODY", document);
  document.documentElement = new FakeNode("HTML", document);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", {
    document, devicePixelRatio: 2, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {},
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return new FakeNode("DIV", document);
}

// The nodes under `node`, and the handlers React has for one (its props).
const all = (node) => [node, ...(node.childNodes ?? []).flatMap(all)];
const propsOf = (node) => node[Object.keys(node).find((key) => key.startsWith("__reactProps$"))];
const fire = (node, name, event = {}) => act(async () => propsOf(node)[name]({ currentTarget: node, stopPropagation() {}, preventDefault() {}, nativeEvent: {}, ...event }));

const IMAGE = { x: 100, y: 50, width: 960, height: 540 };
const STAGE = { width: 1200, height: 700 };
const layer = (fields) => ({
  id: "t", type: "text", text: "Hello", fontFamily: "Inter", fontSize: 96, fontWeight: 400, italic: false, tracking: 0, lineHeight: 1.2,
  textCase: "none", align: "center", fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, x: 0.5, y: 0.5,
  ...fields,
});

let container;
let root;
beforeEach(() => {
  container = stubPage();
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

// The stage as the editor wires it (EditorOverlay): the layer canvas draws the words typed
// (the compositor's draft), moves the editor to where it draws them, and lets the draft go
// once its text is no longer typed in. `seen` gets what it does: the steps made, the
// compositor, the editor's box.
function Stage({ initial, pinned = null, seen }) {
  const [layers, setLayers] = useState(initial);
  const [image, setImage] = useState(IMAGE);
  const [typed, setTyped] = useState(null);
  const compositor = useMemo(() => createLayerCompositor({ isLoaded: () => true, now: () => 0 }), []);
  const canvasRef = useRef(null);
  const boxRef = useRef(null);
  Object.assign(seen, { compositor, boxRef, setLayers, setImage });
  const nodes = useMemo(() => layers.map((one) => ({ id: one.id, layer: one })), [layers]);
  return (
    <div>
      <LayerCanvas ref={canvasRef} compositor={compositor} nodes={nodes} rect={image} size={STAGE} typed={typed} typedBox={boxRef} pictures={new Map()} />
      <TextCanvas
        tool="text" layers={layers} selectedIds={new Set()} imageRect={image} onSelectionChange={() => {}} pinnedSide={() => pinned}
        onPatch={(patch) => setLayers((was) => was.map((one) => ({ ...one, ...patch[one.id] })))}
        onLayersCommit={() => { seen.steps += 1; }}
        onEditingChange={setTyped} onDraft={(id, text) => canvasRef.current?.draft(id, text)} editBoxRef={boxRef}
      />
    </div>
  );
}
async function stage(initial, { strict = false, pinned } = {}) {
  const seen = { steps: 0 };
  const tree = <Stage initial={initial} pinned={pinned} seen={seen} />;
  await act(async () => root.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  return seen;
}
const boxOf = (id) => all(container).find((n) => n.attributes?.["data-editor-layer-wrapper"] === id).childNodes[0];
const editorOf = () => all(container).find((n) => n.attributes?.["data-text-editor"] === "true") ?? null;
async function startTyping(id = "t") {
  await fire(boxOf(id), "onDoubleClick");
  return editorOf();
}
// Words typed in the editor: what the page leaves in it, and its input event (`composing`:
// an IME's, not done).
async function type(editor, words, { composing = false } = {}) {
  editor.childNodes = [Object.assign(new FakeText(words), { parentNode: editor })];
  await fire(editor, "onInput", { nativeEvent: { isComposing: composing } });
}
const drawnWords = (from) => r.log.slice(from).filter(([, method]) => method === "fillText").map(([, , words]) => words);

describe("the editor a text is typed in", () => {
  it("rendered again (a size, a font, a zoom), keeps the words typed and takes the text's layout", async () => {
    const seen = await stage([layer()]);
    const editor = await startTyping();
    expect(editor.writes).toEqual(["Hello"]);
    await type(editor, "Hello there");
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, fontSize: 120, fontFamily: "Caveat", tracking: 0.1 }))));
    expect(editorOf()).toBe(editor);
    expect(editor.writes, "its words written once, as it was put up").toEqual(["Hello"]);
    expect(editor.textContent).toBe("Hello there");
    // 120 on a 1920 output 960 px wide.
    expect([editor.style.fontSize, editor.style.fontFamily, editor.style.letterSpacing]).toEqual(["60px", '"Caveat", sans-serif', "6px"]);
    expect(editor.style.textTransform).toBe("none");
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, textCase: "title" }))));
    expect(editor.style.textTransform).toBe("capitalize");
    expect(editor.writes).toEqual(["Hello"]);
  });

  it("of a text pinned to its left, grows from the edge that was there as it began, on the output as the stage is zoomed", async () => {
    const seen = await stage([layer({ x: 0.5 })], { pinned: "left" });
    await startTyping();
    // The box 120 px wide (its getBoundingClientRect's), its middle 480 px across the output.
    expect([boxOf("t").style.left, boxOf("t").style.transform]).toEqual(["420px", "translate(0, -50%)"]);
    await act(async () => seen.setImage({ ...IMAGE, width: 1920, height: 1080 }));
    expect(boxOf("t").style.left).toBe("840px");
  });

  // Audit R5D-7: the look is the canvas's alone (no second renderer of a text).
  it("shows none of the text's look: transparent words, the caret and an IME's underline in the accent", async () => {
    await stage([layer({
      fillMode: "gradient", gradientFrom: "#ff0000", gradientTo: "#0000ff", shadow: true, shadowColor: "#000000", shadowOpacity: 60,
      shadowX: 4, shadowY: 4, shadowBlur: 8, glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 12, glowIntensity: 2,
      strokeEnabled: true, strokeWidth: 3, strokeColor: "#000000", underline: true, strikethrough: true, opacity: 50,
      bgMode: "solid", bgColor: "#102030",
    })]);
    const { style } = await startTyping();
    expect([style.color, style.WebkitTextFillColor, style.caretColor]).toEqual([ACCENT, "transparent", ACCENT]);
    for (const key of ["filter", "textShadow", "backgroundImage", "backgroundColor", "WebkitBackgroundClip", "WebkitTextStrokeWidth",
      "WebkitTextStrokeColor", "textDecorationLine", "opacity", "visibility", "display"]) {
      expect(style[key], key).toBeUndefined();
    }
  });
});

describe.each([false, true])("typed in on the stage (StrictMode %s)", (strict) => {
  it("draws the words as they are typed, and writes them as one step as it loses the focus: the draft let go of", async () => {
    const seen = await stage([layer()], { strict });
    const editor = await startTyping();
    let from = r.log.length;
    await type(editor, "Hello there");
    expect(seen.compositor.stats().drafts).toEqual({ t: "Hello there" });
    expect(drawnWords(from)).toEqual(["Hello there"]);
    expect(seen.boxRef.current, "the editor's box, placed by the canvas").toBe(editor.parentNode);
    expect(editor.parentNode.style.translate).toMatch(/^-?[\d.e-]+px -?[\d.e-]+px$/);
    expect(seen.steps).toBe(0);

    from = r.log.length;
    await fire(editor, "onBlur");
    expect(editorOf()).toBe(null);
    expect(seen.steps).toBe(1);
    expect(seen.compositor.stats().drafts).toEqual({});
    // Drawn from the picture of the draft: the same words, none made.
    expect(drawnWords(from)).toEqual([]);
    expect(seen.compositor.stats().nodes.map(({ id, drawn }) => [id, drawn])).toEqual([["t", true]]);
    expect(boxOf("t").style.translate).toBe("");
    expect(seen.boxRef.current).toBe(null);
  });

  it("left as it was entered, makes no step", async () => {
    const seen = await stage([layer({ text: "Two\nlines\n" })], { strict });
    // A last line break is one more on the page (P5), in the box (a line as the canvas draws
    // it) and in the editor.
    expect(boxOf("t").childNodes[0].textContent).toBe("Two\nlines\n\n");
    const editor = await startTyping();
    expect(editor.textContent).toBe("Two\nlines\n\n");
    await type(editor, "Two\nlines!\n\n");
    await type(editor, "Two\nlines\n\n");
    await fire(editor, "onBlur");
    expect(editorOf()).toBe(null);
    expect(seen.steps).toBe(0);
    expect(boxOf("t").childNodes[0].textContent).toBe("Two\nlines\n\n");
  });

  // R5's C5c: as Sketch, the stage draws it without its shadow, glow and stroke until it is
  // done (editedLook.js).
  it("draws a text without its shadow, glow and stroke from the double-click until it is done; with them after, from the picture kept where its words are as they were", async () => {
    const seen = await stage([layer({
      shadow: true, shadowColor: "#000000", shadowOpacity: 60, shadowX: 4, shadowY: 4, shadowBlur: 8,
      glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 12, glowIntensity: 2, strokeEnabled: true, strokeWidth: 3, strokeColor: "#000000",
    })], { strict });
    // A shadow or a glow pressed, a stroke drawn, from `from` on.
    const effects = (from) => r.log.slice(from).filter(([, method]) => method === "shadowBlur" || method === "strokeText").length;
    expect(effects(0), "drawn with them").toBeGreaterThan(0);
    let from = r.log.length;
    const editor = await startTyping();
    expect(drawnWords(from), "drawn at once as it is typed in").toEqual(["Hello"]);
    expect(effects(from)).toBe(0);
    from = r.log.length;
    await type(editor, "Hello there");
    expect(drawnWords(from)).toEqual(["Hello there"]);
    expect(effects(from)).toBe(0);
    // Left with Escape: the words as they were, from their picture with them, none made.
    const { rasters } = seen.compositor.stats();
    from = r.log.length;
    await fire(editor, "onKeyDown", { key: "Escape" });
    expect(editorOf()).toBe(null);
    expect(seen.compositor.stats().rasters).toBe(rasters);
    expect(r.log.slice(from).some(([on, method]) => on === "c0.ctx" && method === "drawImage"), "drawn").toBe(true);
    expect(drawnWords(from)).toEqual([]);
    // Typed in again and done: made with them, the words typed.
    const again = await startTyping();
    await type(again, "Hello again");
    from = r.log.length;
    await fire(again, "onBlur");
    expect(seen.steps).toBe(1);
    expect(r.log.slice(from).filter(([, method]) => method === "strokeText").map(([, , words]) => words)).toEqual(["Hello again"]);
    expect(effects(from)).toBeGreaterThan(1);
  });

  it("left with Escape, makes no step and draws the text as it was", async () => {
    const seen = await stage([layer()], { strict });
    const editor = await startTyping();
    await type(editor, "Gone");
    await fire(editor, "onKeyDown", { key: "Escape" });
    expect(editorOf()).toBe(null);
    expect(seen.steps).toBe(0);
    expect(seen.compositor.stats().drafts).toEqual({});
    const from = r.log.length;
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, fillColor: "#ff0000" }))));
    expect(drawnWords(from)).toEqual(["Hello"]);
  });
});

describe("an IME composing", () => {
  it("leaves Escape to the IME", async () => {
    const seen = await stage([layer()]);
    const editor = await startTyping();
    await fire(editor, "onKeyDown", { key: "Escape", nativeEvent: { isComposing: true } });
    expect(editorOf()).toBe(editor);
    expect(seen.steps).toBe(0);
  });

  it("changes nothing of the editor's look, and has the page shape the line whole at each input but one composing", async () => {
    await stage([layer()]);
    const editor = await startTyping();
    const features = [];
    const shaped = () => features.push(editor.style.fontFeatureSettings ?? "");
    await type(editor, "Hello t");
    shaped();
    await type(editor, "Hello ty");
    shaped();
    await type(editor, "Hello ty\u3042", { composing: true });
    shaped();
    await fire(editor, "onCompositionEnd");
    shaped();
    // Set and taken off by turns: each another than before, and never a look.
    expect(features).toEqual(['"dlig" 0', "", "", '"dlig" 0']);
    expect([editor.style.color, editor.style.WebkitTextFillColor, editor.style.caretColor]).toEqual([ACCENT, "transparent", ACCENT]);
  });
});
