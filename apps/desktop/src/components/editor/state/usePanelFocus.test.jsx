// Where the keys' focus goes as a panel of the right card gives way to another: to the control
// it was handed to, else by the card's own rule; never where the pointer pressed. And that
// Return held down is one press. On a page of this test's own, as Chromium has the focus: a
// control that is removed is blurred while it is still there, a hidden one has it a while yet.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POINTER_FOCUS_ATTR } from "../../../ui/buttonLike";
import { useLayer } from "../../../ui/layers";
import { usePanelFocus } from "./usePanelFocus";

const listening = (target) => Object.assign(target, {
  listeners: new Map(),
  addEventListener: (type, listener) => target.listeners.set(type, [...(target.listeners.get(type) ?? []), listener]),
  removeEventListener: (type, listener) => target.listeners.set(type, target.listeners.get(type).filter((one) => one !== listener)),
});
const tell = (target, type, event) => {
  for (const listener of target.listeners?.get(type) ?? []) listener(event);
};

// Of the selectors the hook asks by: `tag[name="value"]:not(:disabled)`, a child of another.
const PART = /^([a-z]*)((?:\[[^\]]+\])*)(:not\(:disabled\))?$/;
function isOne(node, selector) {
  const [own, ...parents] = selector.split(" > ").reverse();
  const [, tag, attributes, enabled] = PART.exec(own);
  const has = [...attributes.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)]
    .every(([, name, value]) => name in node.attributes && (value === undefined || node.attributes[name] === value));
  return (!tag || tag === node.tagName.toLowerCase()) && has && !(enabled && node.disabled)
    && (!parents.length || (!!node.parent && isOne(node.parent, parents.join(" > "))));
}
class Node {
  constructor(tag, attributes = {}, children = []) {
    Object.assign(this, { tagName: tag.toUpperCase(), attributes, disabled: "disabled" in attributes, children: [], parent: null });
    listening(this);
    this.set(children);
  }

  get dataset() { return { editorPanel: this.attributes["data-editor-panel"] }; }
  get type() { return this.attributes.type; }
  hasAttribute(name) { return name in this.attributes; }
  contains(other) {
    for (let node = other; node; node = node.parent) if (node === this) return true;
    return false;
  }
  all() { return this.children.flatMap((child) => [child, ...child.all()]); }
  querySelector(selectors) {
    return this.all().find((node) => selectors.split(", ").some((selector) => isOne(node, selector))) ?? null;
  }
  bubble(type, event) { for (let node = this; node; node = node.parent) tell(node, type, { target: this, ...event }); }
  focus() {
    const was = document.activeElement;
    if (was === this) return;
    if (was !== document.body) was.bubble("focusout", { relatedTarget: this });
    document.activeElement = this;
    this.bubble("focusin", {});
  }
  blur() {
    if (document.activeElement !== this) return;
    this.bubble("focusout", { relatedTarget: null });
    document.activeElement = document.body;
  }
  set(children) {
    for (const gone of this.children.filter((child) => !children.includes(child))) {
      if (gone.contains(globalThis.document?.activeElement)) document.activeElement.blur();
      gone.parent = null;
    }
    this.children = children;
    for (const child of children) child.parent = this;
  }
}
const control = (testid, attributes) => new Node("button", { "data-testid": testid, ...attributes });
const panelOf = (name, children) => new Node("div", { "data-editor-panel": name }, children);

let page; // { root, bar, card }: the editor, with the insert bar and the right card in it
let root;
let props;
let hand;
function Host(given) {
  useLayer(given.open, { kind: "surface" }); // as the editor: with it, what was pressed last is known
  ({ hand } = usePanelFocus({ ...given, cardRef: { current: page.card }, rootRef: { current: page.root } }));
  return null;
}
const render = (patch = {}) => {
  props = { ...props, ...patch };
  act(() => root.render(<StrictMode><Host {...props} /></StrictMode>));
};
// One commit of the editor's: what is in the card, before the hook's effects.
const show = (...panels) => {
  page.card.set(panels);
  render();
};
const focused = () => (document.activeElement === document.body ? null : document.activeElement.attributes["data-testid"]);
const pressPointer = () => tell(document, "pointerdown", {});
const byPointer = (node) => {
  pressPointer();
  node.attributes[POINTER_FOCUS_ATTR] = "";
  node.focus();
};
// A key's event as it is after the document's listeners: whether what it does by itself is prevented.
const pressKey = (target, { key = "Enter", repeat = false } = {}) => {
  let isPrevented = false;
  tell(document, "keydown", { key, repeat, target, preventDefault: () => { isPrevented = true; } });
  return isPrevented;
};

beforeEach(() => {
  page = {};
  page.bar = new Node("div", {}, [control("insert-text"), control("insert-frame")]);
  page.card = new Node("div");
  page.root = new Node("div", {}, [page.bar, page.card]);
  const body = {};
  vi.stubGlobal("document", listening({ activeElement: body, body }));
  vi.stubGlobal("Element", Node);
  vi.stubGlobal("HTMLElement", Node);
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const ownerDocument = { ...on, nodeType: 9 };
  vi.stubGlobal("window", { ...on, document: ownerDocument, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument });
  props = { open: true, owner: "photo 1" };
  render();
  pressKey(page.root, { key: "Tab" }); // the test before may have ended with the pointer
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const image = () => panelOf("image", [control("image-crop"), control("image-lut")]);
const lutPage = () => panelOf("lut", [control("panel-back"), control("lut-0")]);
const inBar = (testid) => page.bar.querySelector(`[data-testid="${testid}"]`);
const inCard = (testid) => page.card.querySelector(`[data-testid="${testid}"]`);

describe("a focus handed on by a press of the keys", () => {
  it("goes to a page's way back, and from it to the row the page was opened from", () => {
    show(image());
    inCard("image-lut").focus();
    hand({ panel: "lut", testId: "panel-back" }, { button: inCard("image-lut") });
    show(lutPage());
    expect(focused()).toBe("panel-back");
    hand({ testId: "image-lut" }, { button: inCard("panel-back") });
    show(image());
    expect(focused()).toBe("image-lut");
  });

  it("goes from the insert bar into the page, and back out of the card to the bar", () => {
    show(image());
    inBar("insert-frame").focus();
    hand({ panel: "frames", testId: "panel-back" }, { button: inBar("insert-frame") });
    show(panelOf("frames", [control("panel-back")]));
    expect(focused()).toBe("panel-back");
    hand({ testId: "insert-frame" }); // Escape: the keys are in the card
    show(image());
    expect(focused()).toBe("insert-frame");
  });

  it("waits for its panel, over commits that have another", () => {
    show(image());
    inCard("image-crop").focus();
    hand({ panel: "crop" }, { button: inCard("image-crop") });
    render();
    expect(focused()).toBe("image-crop");
    show(panelOf("crop", [control("crop-reset", { disabled: "" }), control("crop-free")]));
    expect(focused()).toBe("crop-free");
  });

  it("goes by the card's own rule where the control it names is not there", () => {
    show(lutPage());
    inCard("lut-0").focus();
    hand({ testId: "image-lut" });
    show(panelOf("artboard", [
      control("size"),
      new Node("div", { "data-frame-template": "a" }, [control("a")]),
      new Node("div", { "data-frame-template": "b" }, [control("b", { "aria-current": "true" })]),
    ]));
    expect(focused()).toBe("b");
  });

  it("goes where the keys say they were, on neither: a text typed on the stage", () => {
    show(image());
    hand({ testId: "insert-text" }, { byKeys: true });
    render();
    expect(focused()).toBe("insert-text");
  });

  it("is over with the commit it was for", () => {
    show(image());
    inCard("image-lut").focus();
    hand({ testId: "gone" });
    show(lutPage());
    expect(focused()).toBe("panel-back"); // the first there is
    inCard("lut-0").focus();
    render();
    expect(focused()).toBe("lut-0");
  });

  it.each([
    ["with a press of the pointer", pressPointer, null],
    ["in another opening, which has the card's own rule", () => render({ owner: "photo 2" }), "panel-back"],
  ])("is over %s", (_name, ends, at) => {
    show(image());
    inCard("image-lut").focus();
    hand({ panel: "lut", testId: "lut-0" }, { button: inCard("image-lut") });
    ends();
    show(lutPage());
    expect(focused()).toBe(at);
  });
});

describe("a press of the pointer", () => {
  it("hands nothing on", () => {
    show(image());
    byPointer(inCard("image-lut"));
    hand({ panel: "lut", testId: "panel-back" }, { button: inCard("image-lut") });
    show(lutPage());
    expect(focused()).toBe(null);
    hand({ testId: "image-lut" });
    show(image());
    expect(focused()).toBe(null);
  });

  it("hands nothing on from a button the keys' focus was on, until a key is pressed", () => {
    show(image());
    inCard("image-crop").focus(); // back on the row, by Return in Crop
    pressPointer();
    hand({ panel: "crop" }, { button: inCard("image-crop") });
    show(panelOf("crop", [control("crop-free")]));
    expect(focused()).toBe(null);

    show(image());
    inBar("insert-frame").focus();
    pressPointer();
    pressKey(inBar("insert-frame"));
    hand({ panel: "frames", testId: "panel-back" }, { button: inBar("insert-frame") });
    show(panelOf("frames", [control("panel-back")]));
    expect(focused()).toBe("panel-back");
  });
});

describe("the card's own rule", () => {
  it("takes the focus on to the panel there is, where the keys' control went with the last", () => {
    show(image());
    inCard("image-lut").focus();
    show(panelOf("layer", [control("words")]));
    expect(focused()).toBe("words");
  });

  it("does so where the control is only hidden, as the repaint page's are, and has the focus still", () => {
    const repaint = new Node("div", { "data-editor-panel": "repaint" }, [control("panel-back"), control("generate")]);
    show(repaint);
    inCard("generate").focus();
    delete repaint.attributes["data-editor-panel"];
    show(panelOf("layer", [control("words")]), repaint);
    expect(focused()).toBe("words");
  });

  it("does so where the hidden control was blurred by then", async () => {
    const repaint = new Node("div", { "data-editor-panel": "repaint" }, [control("generate")]);
    show(repaint);
    inCard("generate").focus();
    delete repaint.attributes["data-editor-panel"];
    page.card.set([panelOf("layer", [control("words")]), repaint]);
    repaint.children[0].blur();
    await Promise.resolve();
    render();
    expect(focused()).toBe("words");
  });

  it("leaves a focus given up on purpose, and one still there, where it is", async () => {
    show(image());
    inCard("image-lut").focus();
    render();
    expect(focused()).toBe("image-lut");
    inCard("image-lut").blur();
    await Promise.resolve();
    show(panelOf("layer", [control("words")]));
    expect(focused()).toBe(null);
  });

  it("leaves one given up in the turn of a render, before it is known to be there", () => {
    show(image());
    inCard("image-lut").focus();
    inCard("image-lut").blur();
    render();
    show(panelOf("layer", [control("words")]));
    expect(focused()).toBe(null);
  });

  // A field of the stage's, the search of a dialog: what has the focus by then keeps it.
  it("takes none from what has it by then, though the keys' control went", () => {
    show(image());
    const words = new Node("textarea", { "data-testid": "stage-words" });
    page.bar.set([...page.bar.children, words]);
    inCard("image-lut").focus();
    page.card.set([lutPage()]);
    document.activeElement = words; // by a script, whose focusin the card has no part in
    render();
    expect(focused()).toBe("stage-words");
  });

  it("does nothing for the pointer's focus, for one taken out of the card, and in the editor opened again", () => {
    show(image());
    byPointer(inCard("image-lut"));
    show(lutPage());
    expect(focused()).toBe(null);
    inCard("lut-0").focus();
    inBar("insert-text").focus();
    show(image());
    expect(focused()).toBe("insert-text");
    inCard("image-lut").focus();
    render({ open: false });
    page.card.set([]);
    page.card.set([lutPage()]); // there with the commit that opens it
    render({ open: true });
    expect(focused()).toBe(null);
  });
});

describe("Return held down", () => {
  it("is one press, whatever has the focus by the repeats", () => {
    show(image());
    expect(pressKey(inCard("image-lut"))).toBe(false);
    show(lutPage());
    expect(pressKey(inCard("panel-back"), { repeat: true })).toBe(true);
    expect(pressKey(new Node("textarea"), { repeat: true })).toBe(true); // a new text's words
    expect(pressKey(inCard("panel-back"))).toBe(false); // let go of, and pressed again
  });

  it("in no field is nothing's to go on in, though it has the focus still", () => {
    show(image());
    const stage = new Node("div");
    pressKey(stage);
    expect(pressKey(stage, { repeat: true })).toBe(true);
  });

  it("on the stage, or in a field that is left by it, does not press the button that comes", () => {
    show(image());
    for (const from of [new Node("div"), new Node("input"), new Node("input", { type: "range" })]) {
      expect(pressKey(from)).toBe(false);
      expect(pressKey(inCard("image-lut"), { repeat: true })).toBe(true);
    }
  });

  it("goes on in the field it was pressed in, and other keys anywhere", () => {
    show(image());
    const words = new Node("textarea");
    pressKey(words);
    expect(pressKey(words, { repeat: true })).toBe(false);
    pressKey(inCard("image-lut"), { key: "ArrowDown" });
    expect(pressKey(inCard("image-lut"), { key: "ArrowDown", repeat: true })).toBe(false);
  });

  it("is nothing of a closed editor's", () => {
    show(image());
    pressKey(inCard("image-lut"));
    render({ open: false });
    expect(pressKey(inCard("image-lut"), { repeat: true })).toBe(false);
  });
});
