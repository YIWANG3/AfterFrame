import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLastTool } from "./useLastTool";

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
let last; // the ref
let strict;
function Host({ tool, owner }) {
  last = useLastTool(tool, owner);
  return null;
}
const show = (tool, owner = "a") => act(async () => {
  const host = <Host tool={tool} owner={owner} />;
  root.render(strict ? <StrictMode>{host}</StrictMode> : host);
});

beforeEach(() => {
  root = createRoot(stubDocument());
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

for (const mode of ["plain", "StrictMode"]) {
  describe(`the tool from before Crop (${mode})`, () => {
    beforeEach(() => { strict = mode === "StrictMode"; });

    it("none on a photo just opened, then the last one used, not Crop", async () => {
      await show("crop");
      expect(last.current).toBe(null);
      await show("frame");
      await show("split");
      expect(last.current).toBe("split");
      await show("crop");
      expect(last.current).toBe("split");
      await show("text");
      await show("crop");
      expect(last.current).toBe("text");
    });

    it("another photo, which opens on Crop, has none of it; nor has the same one opened again", async () => {
      await show("crop");
      await show("text");
      await show("crop", "b");
      expect(last.current).toBe(null);
      await show("frame", "b");
      await show("crop", null);
      expect(last.current).toBe(null);
      await show("crop", "b");
      expect(last.current).toBe(null);
    });

    it("a tool the photo starts on counts", async () => {
      await show("text");
      expect(last.current).toBe("text");
      await show("frame", "b");
      expect(last.current).toBe("frame");
    });
  });
}
