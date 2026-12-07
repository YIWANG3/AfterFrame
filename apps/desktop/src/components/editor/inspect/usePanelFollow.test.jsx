// The right card following what the user picks in the layers panel (U2's question 1), with
// React's own state, in StrictMode and out of it: one pick is one follow, a pick by ⇧ or ⌘ is
// made of the selection there is, and nothing else that selects is followed.

import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardOf, photoOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { FRAME_ID } from "../doc/legacy";
import { openBoard } from "../doc/testing/boardEdit";
import { createDefaultLayer } from "../textState";
import { usePanelFollow } from "./usePanelFollow";

const { doc } = openBoard()
  .template(componentFromBuiltin({ id: "bar-id" }))
  .attach(createDefaultLayer({ id: "words", text: "words", x: 0.5, y: 0.5 }));
const PHOTO = photoOf(doc).id;
const ARTBOARD = boardOf(doc).id;

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let editor; // what the host's last render had: { pick, selectedIds, tool, select }
let calls; // in order: "flush", ["select", ids], ["switch", tool]
beforeEach(() => {
  calls = [];
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

// The editor's selection and tool as React state, and the hook on them.
function Host({ tool: first, selected }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set(selected));
  const [tool, setTool] = useState(first);
  const pick = usePanelFollow({
    doc, selectedIds, tool,
    setSelectedIds: (next) => {
      calls.push(["select", [...next]]);
      setSelectedIds(next);
    },
    flush: () => calls.push("flush"),
    switchTool: (next) => {
      calls.push(["switch", next]);
      setTool(next);
    },
  });
  // What selects otherwise (the canvas, the backdoor): the selection alone.
  editor = { pick, selectedIds, tool, select: setSelectedIds };
  return null;
}
let opens = 0; // a key of each: another editor, its state anew
function opened(tool, { strict = true, selected = [] } = {}) {
  const host = <Host key={(opens += 1)} tool={tool} selected={selected} />;
  act(() => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
  return editor;
}
const switches = () => calls.filter((call) => call[0] === "switch");

describe.each([["in StrictMode", true], ["out of it", false]])("a pick in the layers panel, %s", (_name, strict) => {
  it("that the tool can't edit opens Properties once, after what was waiting is a step", () => {
    opened("text", { strict });
    act(() => editor.pick(new Set([PHOTO])));
    expect(calls).toEqual(["flush", ["select", [PHOTO]], ["switch", "inspect"]]);
    expect([editor.tool, [...editor.selectedIds]]).toEqual(["inspect", [PHOTO]]);
  });

  it("by ⇧ or ⌘ is made of the selection there is, once, and followed by what it makes", () => {
    opened("text", { strict, selected: ["words"] });
    const toggle = vi.fn((now) => new Set([...now, PHOTO]));
    act(() => editor.pick(toggle));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect([...toggle.mock.calls[0][0]]).toEqual(["words"]);
    expect([[...editor.selectedIds], editor.tool]).toEqual([["words", PHOTO], "inspect"]);
    expect(switches()).toEqual([["switch", "inspect"]]);
  });

  it("that the tool can edit, or of nothing, leaves the tool as it is", () => {
    opened("text", { strict, selected: [PHOTO] });
    act(() => editor.pick(new Set(["words"])));
    act(() => editor.pick(new Set([`${FRAME_ID}/model`])));
    act(() => editor.pick(new Set()));
    expect(editor.tool).toBe("text");
    expect(switches()).toEqual([]);
    expect(calls.filter((call) => call === "flush")).toHaveLength(3);
  });
});

describe("what selects but a pick in the layers panel", () => {
  it("is not followed: the tool stays whatever is selected", () => {
    opened("lut", { selected: ["words"] });
    for (const ids of [[ARTBOARD], ["words"], [PHOTO, "words"]]) act(() => editor.select(new Set(ids)));
    expect([...editor.selectedIds]).toEqual([PHOTO, "words"]);
    expect([editor.tool, calls]).toEqual(["lut", []]);
  });
});

describe("each tool, by question 1's table", () => {
  it("stays for what it can edit and opens Properties for the rest", () => {
    const after = (tool, ids) => {
      calls = [];
      opened(tool, { strict: false });
      act(() => editor.pick(new Set(ids)));
      return editor.tool;
    };
    expect(after("crop", ["words"])).toBe("crop");
    expect(after("split", [ARTBOARD])).toBe("split");
    expect(after("frame", [PHOTO])).toBe("frame");
    expect(after("frame", [ARTBOARD, "words"])).toBe("inspect");
    expect(after("lut", [PHOTO])).toBe("lut");
    expect(after("lut", [ARTBOARD])).toBe("inspect");
    expect(after("sticker", ["words"])).toBe("inspect");
    expect(after("ai", [`${FRAME_ID}/model`])).toBe("inspect");
    expect(after("text", [ARTBOARD])).toBe("inspect");
    expect(after("inspect", [PHOTO])).toBe("inspect");
  });
});
