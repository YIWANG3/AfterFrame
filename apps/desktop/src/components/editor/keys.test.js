import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterAction, isField, isTextField, shouldIgnoreKey, takeFocus } from "./keys";

describe("a control that has the focus", () => {
  class FakeElement {
    constructor(tagName, type, isContentEditable = false) { Object.assign(this, { tagName, type, isContentEditable }); }
  }
  beforeEach(() => vi.stubGlobal("HTMLElement", FakeElement));
  afterEach(() => vi.unstubAllGlobals());

  // Has it keys of its own; is a shortcut left to it; is it typed in, so that Esc leaves it.
  const asked = (element) => [isField(element), shouldIgnoreKey({ target: element }), isTextField(element)];

  it.each([
    ["INPUT", "text", [true, true, true]],
    ["INPUT", "search", [true, true, true]],
    ["INPUT", "number", [true, true, true]],
    ["INPUT", "password", [true, true, true]],
    ["TEXTAREA", "textarea", [true, true, true]],
    ["INPUT", "range", [true, false, false]],
    ["INPUT", "checkbox", [true, true, false]],
    ["INPUT", "color", [true, true, false]],
    ["SELECT", "select-one", [true, true, false]],
    ["BUTTON", "button", [false, false, false]],
    ["DIV", undefined, [false, false, false]],
  ])("%s %s", (tagName, type, expected) => {
    expect(asked(new FakeElement(tagName, type))).toEqual(expected);
  });

  it("is one where the words on the stage are typed, and none where the page has the focus or nothing has", () => {
    expect(asked(new FakeElement("DIV", undefined, true))).toEqual([true, true, true]);
    for (const none of [null, undefined, {}]) expect(asked(none)).toEqual([false, false, false]);
  });
});

const actions = (event) => ["crop", "split", "properties"].map((mode) => enterAction(mode, event));

describe("a press on a canvas", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the focus from what has it, unless that is what is pressed", () => {
    const words = {};
    const focused = { blur: vi.fn(), contains: (target) => target === words };
    vi.stubGlobal("document", { activeElement: focused });
    takeFocus({ target: words });
    expect(focused.blur).not.toHaveBeenCalled();
    takeFocus({ target: {} });
    expect(focused.blur).toHaveBeenCalledOnce();
    vi.stubGlobal("document", { activeElement: null });
    takeFocus({ target: {} });
  });
});

describe("Return", () => {
  it("is Done in Crop and exports in Split; in Properties, whatever its page, it does nothing", () => {
    expect(actions({ repeat: false })).toEqual(["done", "export", null]);
  });

  it("held down does nothing more", () => {
    expect(actions({ repeat: true })).toEqual([null, null, null]);
  });
});
