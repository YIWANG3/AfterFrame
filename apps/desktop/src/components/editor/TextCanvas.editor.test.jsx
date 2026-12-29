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
import { testHooksInPlace } from "../../testing/testHooksInPlace";
import { recorder } from "./render/testing/recordingContext";
import { createLayerCompositor } from "./render/layerCompositor";
import { LayerCanvas } from "./components/PlanCanvas";
import TextCanvas, { COMPOSING_HIGHLIGHT, composingLine } from "./TextCanvas";

const hooks = testHooksInPlace();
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
const NOTHING = { moved: { ids: [], leaves: [], isOne: false }, hasHandles: false, outlined: [] };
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
// compositor, the editor's box, how the typing of a text given to it (`typeIn`, let go of
// once it is taken) ended.
function Stage({ initial, pinned = null, given = null, seen }) {
  const [layers, setLayers] = useState(initial);
  const [image, setImage] = useState(IMAGE);
  const [typed, setTyped] = useState(null);
  const [typeIn, setTypeIn] = useState(given);
  const compositor = useMemo(() => createLayerCompositor({ isLoaded: () => true, now: () => 0 }), []);
  const canvasRef = useRef(null);
  const boxRef = useRef(null);
  Object.assign(seen, { compositor, boxRef, canvasRef, setLayers, setImage, typeIn, setTypeIn });
  const nodes = useMemo(() => layers.map((one) => ({ id: one.id, layer: one })), [layers]);
  return (
    <div>
      <LayerCanvas ref={canvasRef} compositor={compositor} nodes={nodes} rect={image} size={STAGE} typed={typed} typedBox={boxRef} pictures={new Map()} />
      <TextCanvas
        layers={layers} selection={NOTHING} imageRect={image} onPick={() => {}} onSelect={() => {}} onPressBeside={() => {}} onOpen={() => true} pinnedSide={() => pinned}
        onWords={(id, text) => {
          setLayers((was) => was.map((one) => (one.id === id ? { ...one, text } : one)));
          seen.steps += 1;
        }}
        typeIn={typeIn} onTypeInTaken={() => setTypeIn(null)} onTypingEnded={(how) => seen.ended.push(how)}
        onEditingChange={setTyped} onDraft={(id, text) => canvasRef.current?.draft(id, text)} editBoxRef={boxRef}
      />
    </div>
  );
}
async function stage(initial, { strict = false, pinned, given } = {}) {
  const seen = { steps: 0, ended: [] };
  const tree = <Stage initial={initial} pinned={pinned} given={given} seen={seen} />;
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
// A key on it. As in a page, an editor that is blurred is told so.
async function press(editor, key, event = {}) {
  editor.blur = () => propsOf(editor).onBlur({ currentTarget: editor });
  await fire(editor, "onKeyDown", { key, ...event });
}
const textOf = (id) => boxOf(id).childNodes[0].textContent;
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
  it("shows none of the text's look: transparent words (fill and colour), the caret in the accent", async () => {
    await stage([layer({
      fillMode: "gradient", gradientFrom: "#ff0000", gradientTo: "#0000ff", shadow: true, shadowColor: "#000000", shadowOpacity: 60,
      shadowX: 4, shadowY: 4, shadowBlur: 8, glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 12, glowIntensity: 2,
      strokeEnabled: true, strokeWidth: 3, strokeColor: "#000000", underline: true, strikethrough: true, opacity: 50,
      bgMode: "solid", bgColor: "#102030",
    })]);
    const { style } = await startTyping();
    // Its colour clear too: Chromium's spellchecker paints a misspelt word in it (C7c, G16).
    expect([style.color, style.WebkitTextFillColor, style.caretColor]).toEqual(["transparent", "transparent", ACCENT]);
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

  // R5's C7f: what an agent does to the text typed in. The words each compose draws it with
  // (traced: its draft's, or its own) from `run` on.
  async function drawnWith(seen, run) {
    hooks().traceLayers(seen.canvasRef.current.canvas);
    await run();
    return hooks().layersTraced(seen.canvasRef.current.canvas).composes.map(({ texts }) => texts.t ?? null);
  }

  it("taken out while it is typed in and put back as it was: up again with the document's words, which are drawn, its draft gone with it, placed by the canvas", async () => {
    const other = layer({ id: "u", text: "Other", y: 0.8 });
    const seen = await stage([layer(), other], { strict });
    const editor = await startTyping();
    await type(editor, "HelloXYZ");
    expect(seen.compositor.stats().drafts).toEqual({ t: "HelloXYZ" });
    await act(async () => seen.setLayers([other]));
    expect(editorOf()).toBe(null);
    expect(seen.compositor.stats().drafts, "taken out: its draft with it").toEqual({});
    const drew = await drawnWith(seen, () => act(async () => seen.setLayers([layer(), other])));
    const again = editorOf();
    expect(again, "its editor up again (still the text typed in)").not.toBe(null);
    expect(again).not.toBe(editor);
    // (Under StrictMode its mount's effect is run twice: the same words written again.)
    expect(new Set(again.writes), "the document's words written in").toEqual(new Set(["Hello"]));
    expect(drew.length).toBeGreaterThan(0);
    expect(drew, "the document's words drawn").toEqual(drew.map(() => "Hello"));
    expect(seen.compositor.stats().drafts).toEqual({});
    // Placed by the canvas, as one put up by a double-click is.
    expect(seen.boxRef.current, "the editor's box, placed by the canvas").toBe(again.parentNode);
    expect(again.parentNode.style.translate).toMatch(/^-?[\d.e-]+px -?[\d.e-]+px$/);
    expect(seen.steps).toBe(0);
  });

  it("its words changed under it (an agent's): it keeps its own, and they are drawn, a key typed or none; left with Escape, the document's", async () => {
    for (const typed of ["", " there"]) {
      const seen = await stage([layer()], { strict });
      const editor = await startTyping();
      expect(seen.compositor.stats().drafts, "no draft as it is put up").toEqual({});
      if (typed) await type(editor, `Hello${typed}`);
      const drew = await drawnWith(seen, () => act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, text: "Agent" })))));
      expect(editorOf()).toBe(editor);
      expect([new Set(editor.writes), editor.textContent], "its own words, written as it was put up only").toEqual([new Set(["Hello"]), `Hello${typed}`]);
      expect(drew.at(-1), `${typed || "no key"}: the editor's words drawn`).toBe(`Hello${typed}`);
      expect(seen.compositor.stats().drafts).toEqual({ t: `Hello${typed}` });
      // Changed to the editor's own: drawn from the document, no draft.
      await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, text: `Hello${typed}` }))));
      expect(seen.compositor.stats().drafts).toEqual({});
      await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, text: "Agent" }))));
      const left = await drawnWith(seen, () => fire(editor, "onKeyDown", { key: "Escape" }));
      expect(editorOf()).toBe(null);
      expect(left.at(-1), "left: the document's words drawn").toBe("Agent");
      expect(seen.compositor.stats().drafts).toEqual({});
      expect(seen.steps).toBe(0);
      await act(async () => root.render(<div />));
    }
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

// One just put on the photo, say (`typeIn`).
describe.each([false, true])("a text given to be typed in (StrictMode %s)", (strict) => {
  const NEW = layer({ id: "new", text: "New text" });

  it("is typed in once it is among the layers, all its words chosen, and is then let go of", async () => {
    const seen = await stage([layer()], { strict });
    await act(async () => seen.setTypeIn("new"));
    expect([editorOf(), seen.typeIn]).toEqual([null, "new"]);
    await act(async () => seen.setLayers((was) => [...was, NEW]));
    expect([editorOf().textContent, document.activeElement === editorOf(), seen.typeIn]).toEqual(["New text", true, null]);
    // From its middle: it is pinned to nothing yet.
    expect(boxOf("new").style.transform).toBe("translate(-50%, -50%) rotate(0deg)");
    expect([seen.steps, seen.ended]).toEqual([0, []]);
  });

  it("grows from its middle, wherever the text typed in before it grew from", async () => {
    const seen = await stage([layer(), NEW], { strict, pinned: "left" });
    await startTyping();
    expect(boxOf("t").style.transform).toBe("translate(0, -50%)");
    await act(async () => seen.setTypeIn("new"));
    expect([boxOf("new").style.left, boxOf("new").style.transform]).toEqual(["480px", "translate(-50%, -50%) rotate(0deg)"]);
  });

  it("is so when it is there as the stage is put up", async () => {
    const seen = await stage([layer(), NEW], { strict, given: "new" });
    expect([editorOf()?.textContent, seen.typeIn]).toEqual(["New text", null]);
  });

  it("left with Escape or ⌘Return, keeps the words as one step, and says a key ended it", async () => {
    for (const [key, event] of [["Escape"], ["Enter", { metaKey: true }]]) {
      const seen = await stage([NEW], { strict, given: "new" });
      const editor = editorOf();
      await type(editor, "Night boats");
      await press(editor, key, event);
      expect([editorOf(), seen.steps, textOf("new"), seen.ended], key).toEqual([null, 1, "Night boats", [{ byKey: true }]]);
      await act(async () => root.render(<div />));
    }
  });

  it("left with Escape and no word typed, makes no step", async () => {
    const seen = await stage([NEW], { strict, given: "new" });
    await press(editorOf(), "Escape");
    expect([editorOf(), seen.steps, textOf("new"), seen.ended]).toEqual([null, 0, "New text", [{ byKey: true }]]);
  });

  it("left with a press elsewhere, keeps the words, and says no key ended it", async () => {
    const seen = await stage([NEW], { strict, given: "new" });
    await type(editorOf(), "Night boats");
    await fire(editorOf(), "onBlur");
    expect([seen.steps, textOf("new"), seen.ended]).toEqual([1, "Night boats", [{ byKey: false }]]);
  });

  it("a word of it double-clicked, Escape keeps the words still; double-clicked once it is done, it takes them back and nothing is said", async () => {
    const seen = await stage([NEW], { strict, given: "new" });
    await fire(boxOf("new"), "onDoubleClick");
    await type(editorOf(), "Night boats");
    await press(editorOf(), "Escape");
    expect([seen.steps, textOf("new"), seen.ended]).toEqual([1, "Night boats", [{ byKey: true }]]);
    const editor = await startTyping("new");
    await type(editor, "Gone");
    await press(editor, "Escape");
    expect([editorOf(), seen.steps, textOf("new"), seen.ended]).toEqual([null, 1, "Night boats", [{ byKey: true }]]);
  });

  // An agent's edit can take it out while it is typed in, and bring it back.
  it("taken out while it is typed in and let go of, it is as any other once it is back: double-clicked, Escape takes the words back", async () => {
    const seen = await stage([NEW], { strict, given: "new" });
    await act(async () => seen.setLayers([]));
    const canvas = all(container).find((node) => propsOf(node)?.onPointerDownCapture);
    await fire(canvas, "onPointerDown", { target: canvas });
    await act(async () => seen.setLayers([NEW]));
    expect(editorOf()).toBeNull();
    const editor = await startTyping("new");
    await type(editor, "Gone");
    await press(editor, "Escape");
    expect([editorOf(), seen.steps, textOf("new"), seen.ended]).toEqual([null, 0, "New text", []]);
  });

  it("leaves Escape to an IME that composes", async () => {
    const seen = await stage([NEW], { strict, given: "new" });
    await press(editorOf(), "Escape", { nativeEvent: { isComposing: true } });
    expect([editorOf() !== null, seen.ended]).toEqual([true, []]);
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

  it("keeps the editor's colour clear through a composing input, a render and the composition's end, and has the page shape the line whole at each input but the composing one", async () => {
    const seen = await stage([layer()]);
    const editor = await startTyping();
    const features = [];
    const shaped = () => features.push(editor.style.fontFeatureSettings ?? "");
    await type(editor, "Hello t");
    shaped();
    await type(editor, "Hello ty");
    shaped();
    const colours = [editor.style.color];
    await type(editor, "Hello ty\u3042", { composing: true });
    shaped();
    colours.push(editor.style.color);
    // Rendered again while it composes (a draft, a zoom).
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, fontSize: 120 }))));
    colours.push(editor.style.color);
    await fire(editor, "onCompositionEnd");
    shaped();
    colours.push(editor.style.color);
    // Set and taken off by turns: each another than before, and never a look.
    expect(features).toEqual(['"dlig" 0', "", "", '"dlig" 0']);
    // Clear before, at and after the composing input: the spellchecker paints a misspelt word in
    // it (EDITOR_LOOK). (No composition begun here, and the page has no highlights: the fill as
    // an IME composes is the next describe's.)
    expect(colours).toEqual(["transparent", "transparent", "transparent", "transparent"]);
    expect([editor.style.WebkitTextFillColor, editor.style.caretColor]).toEqual(["transparent", ACCENT]);
  });
});

// Chromium underlines the words an IME composes in the colour the IME gives its line, else in the
// editor's fill, which is clear (R5's C5). While an IME composes (C7d) the fill is the line's
// colour, the text's fill at the layer's opacity, and a highlight is over all the editor's words,
// which keeps them clear (Chromium paints them in the editor's clear `color`; index.css's
// ::highlight rule only says so again); once it is done, neither.
describe("the words an IME composes, underlined", () => {
  it("in the text's fill at the layer's opacity; a gradient's first end not clear; the accent where the fill is (nearly) clear", () => {
    expect(composingLine(layer())).toBe("rgba(255,255,255,1)");
    expect(composingLine(layer({ fillColor: "#1e3cb4", fillOpacity: 50 }))).toBe("rgba(30,60,180,0.5)");
    // Faded with the layer: `main`'s editor had the layer's opacity in its style (reasoned, not read).
    expect(composingLine(layer({ opacity: 30 }))).toBe("rgba(255,255,255,0.3)");
    expect(composingLine(layer({ fillColor: "#f5efe4", opacity: 88 }))).toBe("rgba(245,239,228,0.88)");
    expect(composingLine(layer({ fillColor: "#1e3cb4", fillOpacity: 50, opacity: 88 }))).toBe("rgba(30,60,180,0.44)");
    expect(composingLine(layer({ fillColor: "transparent" }))).toBe(ACCENT);
    expect(composingLine(layer({ fillOpacity: 10 }))).toBe(ACCENT);
    // The accent is the editor's own, as its caret: not faded.
    expect(composingLine(layer({ fillColor: "transparent", opacity: 30 }))).toBe(ACCENT);
    const gradient = { fillMode: "gradient", gradientFrom: "#f6e3a8", gradientTo: "#b97f2e" };
    expect(composingLine(layer(gradient))).toBe("rgba(246,227,168,1)");
    expect(composingLine(layer({ ...gradient, gradientFromOpacity: 0 }))).toBe("rgba(185,127,46,1)");
    expect(composingLine(layer({ ...gradient, opacity: 50 }))).toBe("rgba(246,227,168,0.5)");
  });

  // The page's highlights stubbed, the editor put up on a text: the node the highlight's range
  // covers (selectNodeContents), or null.
  async function composer(fields = {}) {
    const highlights = new Map();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", class { constructor(...ranges) { this.ranges = ranges; } });
    document.createRange = () => ({ selectNodeContents(node) { this.node = node; } });
    const seen = await stage([layer(fields)]);
    const editor = await startTyping();
    const covered = () => highlights.get(COMPOSING_HIGHLIGHT)?.ranges[0]?.node ?? null;
    return { seen, editor, highlights, covered };
  }

  it("while it composes: all the editor's words drawn clear, its fill the line's colour, as the text changes too; once it is done, neither", async () => {
    const { seen, editor, highlights, covered } = await composer({ opacity: 30 });
    await type(editor, "Hello t");
    expect([covered(), editor.style.WebkitTextFillColor]).toEqual([null, "transparent"]);
    await fire(editor, "onCompositionStart");
    expect(covered()).toBe(editor);
    expect([editor.style.WebkitTextFillColor, editor.style.color]).toEqual(["rgba(255,255,255,0.3)", "transparent"]);
    // Each update covered again (defensive: the words composed in a node of their own were never seen).
    highlights.clear();
    await type(editor, "Hello t\u3042", { composing: true });
    expect(covered()).toBe(editor);
    // Its opacity changed while it composes (an agent's): the line's colour with it.
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, opacity: 50 }))));
    expect(editor.style.WebkitTextFillColor).toBe("rgba(255,255,255,0.5)");
    await fire(editor, "onCompositionEnd");
    expect([covered(), editor.style.WebkitTextFillColor, editor.style.color]).toEqual([null, "transparent", "transparent"]);
    // Rendered again once it is done: clear still.
    await act(async () => seen.setLayers((was) => was.map((one) => ({ ...one, opacity: 80 }))));
    expect(editor.style.WebkitTextFillColor).toBe("transparent");
    // A composing input with no composition begun (none to draw): nothing.
    await type(editor, "Hello t\u3044", { composing: true });
    expect([covered(), editor.style.WebkitTextFillColor]).toEqual([null, "transparent"]);
  });

  it("taken down while it composes: no highlight left", async () => {
    const { editor, highlights } = await composer();
    await fire(editor, "onCompositionStart");
    expect(highlights.has(COMPOSING_HIGHLIGHT)).toBe(true);
    await act(async () => root.render(<div />));
    expect(highlights.has(COMPOSING_HIGHLIGHT)).toBe(false);
  });

  it("where the page has no highlights, its fill stays clear while it composes: its words would be drawn in it", async () => {
    vi.stubGlobal("CSS", {});
    await stage([layer()]);
    const editor = await startTyping();
    await fire(editor, "onCompositionStart");
    await type(editor, "Hello\u3042", { composing: true });
    expect(editor.style.WebkitTextFillColor).toBe("transparent");
  });
});
