// When the swatch's colours are read, with the plain preview they are of.

import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "../render/testing/recordingContext";
import { usePlainPreview } from "./usePlainPreview";
import { useSettledPalette } from "./useSettledPalette";

const CROP = { x: 0.1, y: 0.1, width: 0.5, height: 0.6 };
const GRADED = { gradedId: "lut", gradedBytes: 1000, lutShown: true, strength: 0.5 };

// Just enough of a document for a component that draws nothing, with canvases that
// log what they are told.
let r;
function stubDocument() {
  r = recorder();
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: r.document.createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}
const reads = () => r.log.filter(([, method]) => method === "getImageData").length;
const cutsOf = (name) => r.log.filter(([, method, of]) => method === "drawImage" && of === name).length;

let root;
let colors; // what the hook returned last
let props;
let strict;
// As the frame's canvas draws.
function Artboard({ plain, usesColors }) {
  useLayoutEffect(() => {
    plain.get();
    if (usesColors) plain.palette();
  }, [plain.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
function Host({ wanted, usesColors, ...rest }) {
  const plain = usePlainPreview({ open: true, gradeCurrent: true, freeAngle: 0, ...rest });
  colors = useSettledPalette(wanted, plain);
  return <Artboard plain={plain} usesColors={usesColors} />;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  strict = false;
  root = createRoot(stubDocument());
  props = { wanted: true, usesColors: false, base: r.picture("base", 2200, 1467), crop: CROP };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the swatch's colours", () => {
  it("are there at once where there were none, and not while they aren't wanted", async () => {
    await show({ wanted: false });
    await wait(1000);
    expect([colors, reads()]).toEqual([null, 0]);
    await show({ wanted: true });
    await wait(0);
    expect(colors).toEqual({ top: expect.stringMatching(/^#/), bottom: expect.stringMatching(/^#/) });
    await show({ wanted: false });
    expect(colors).toBe(null);
  });

  it("in StrictMode too", async () => {
    strict = true;
    await show();
    await wait(0);
    expect(colors).not.toBe(null);
  });

  it("stay through a zoom of a straightened photo, and are read once, when it is still", async () => {
    for (const graded of [{}, { graded: r.picture("graded", 2200, 1467), ...GRADED }]) {
      await show({ freeAngle: 5, ...graded });
      await wait(1000);
      const [before, had] = [reads(), colors];
      for (let n = 1; n <= 10; n++) {
        await show({ crop: { ...CROP, width: 0.5 - n * 0.002 } });
        await wait(30);
      }
      expect([reads(), colors]).toEqual([before, had]);
      await wait(150);
      expect(reads() - before).toBe(graded.graded ? 2 : 1); // of a cut each
      expect(colors).not.toBe(had);
      await show({ crop: CROP });
      await wait(1000);
    }
  });

  it("of a new picture are read from the cut that is on screen: there is one of it, read once", async () => {
    await show({ usesColors: true });
    await wait(1000);
    expect([cutsOf("base"), reads()]).toEqual([1, 1]);
    await show({ base: r.picture("turned", 1467, 2200) });
    await wait(1000);
    expect([cutsOf("turned"), reads()]).toEqual([1, 2]);
  });

  it("go with the picture", async () => {
    await show();
    await wait(1000);
    expect(colors).not.toBe(null);
    await show({ base: null });
    expect(colors).toBe(null);
  });
});
