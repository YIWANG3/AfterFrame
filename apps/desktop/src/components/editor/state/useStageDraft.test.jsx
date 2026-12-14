// What the hook adds to render/stageDraft.js: functions that stay the same ones and go by
// the latest render, a tier asked for, and what is let go of when.

import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { recorder } from "../render/testing/recordingContext";
import { useStageDraft } from "./useStageDraft";

const S1 = { w: 6000, h: 4000 };
const CROP = { x: 0.1, y: 0.1, width: 0.5, height: 0.6 };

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

let root;
let draft;
let props;
let strict;
let inChild = null; // called in a child's layout effect, as the frame's canvas draws
function Child({ given }) {
  useLayoutEffect(() => { inChild?.(given); }, [given.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
function Host(hookProps) {
  draft = useStageDraft(hookProps);
  return <Child given={draft} />;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const edit = (patch = {}) => ({ quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: CROP, ...patch });
const picturesOf = () => ({
  preview: r.picture("preview", 2200, 1467),
  transformedPreview: r.picture("turned", 2200, 1467),
  frames: makeFrames(geometryFromLegacy(edit()), { s1: S1 }),
  s1: S1,
});
const released = () => r.log.filter(([, side, v]) => side === "width" && v === 0).length;

beforeEach(() => {
  strict = false;
  inChild = null;
  root = createRoot(stubDocument());
  props = { open: true, pictures: picturesOf(), edit: edit(), gradeCurrent: true };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("the stage's draft", () => {
  it("is nothing without a picture, nor closed", async () => {
    await show({ open: false });
    expect([draft.key, draft.tier, draft.ready, draft.get()]).toEqual([null, null, false, null]);
    await show({ open: true });
    expect([draft.tier, draft.ready, !!draft.key]).toEqual(["preview", true, true]);
  });

  it("has functions that stay the same ones and go by the latest render", async () => {
    await show();
    const { get, at } = draft;
    const first = get();
    await show({ edit: edit({ freeAngle: 3 }) });
    expect([draft.get, draft.at]).toEqual([get, at]);
    expect(get()).not.toBe(first);
    expect(at("auto")).toBe(get());
    expect(at("preview")).toBe(get());
    expect(at("roi")).toBe(null); // there is no raster
  });

  it("has what a child draws in its layout effect, in StrictMode too", async () => {
    strict = true;
    const seen = [];
    inChild = (given) => seen.push(given.get()?.width ?? null);
    await show();
    expect(seen.at(-1)).toBe(1100);
  });

  it("is let go of with the picture, and once unmounted", async () => {
    await show();
    draft.get();
    const before = released();
    await show({ pictures: picturesOf() });
    expect(released()).toBeGreaterThan(before);
    draft.get();
    const kept = released();
    await act(async () => root.unmount());
    expect(released()).toBeGreaterThan(kept);
    root = createRoot(stubDocument());
  });
});
