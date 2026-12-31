// The margins of a frame around a camera, and a ratio that is the photo's turned, while the crop
// is dragged and something else is done in the middle of the drag: whose they go on being, by
// which of the documents has those the drag writes (editHistory.js follow).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aspectRatioOf } from "../../../../shared/aspectRatios.mjs";
import { setCrop, setMargins } from "./canvasCommands";
import { boardOf, patchBoard, photoOf } from "./commands";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { componentOf, frameOf, unitOf } from "./frameCommands";
import { withGeometry } from "./testing/edit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { turnedBoard } from "./testing/turnedBoard";

const S1 = { w: 6048, h: 4024 };
const CANON = EXIF["Canon R5"];
const ENV = { ...envOf(CANON), version: 1 };
const EDGES = ["top", "right", "bottom", "left"];

beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
afterAll(() => vi.unstubAllGlobals());

let h;
beforeEach(() => {
  let view = { zoom: 1 };
  h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.seed({ s1: S1, source: { assetId: 1, path: "/a.jpg" } });
});

const sizeNow = () => boardOf(h.live.doc).size;
const withMargins = (pad) => (doc, { head }) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head);
const turnBoard = () => h.command((doc) => turnedBoard(doc, h.layoutOf));

// The margins in the camera's units, or as they are where there is none.
function unitsNow() {
  const { doc } = h.live;
  const mockup = frameOf(doc)?.params.mockup;
  const unit = mockup ? unitOf(doc, componentOf(doc), mockup) : 1;
  return EDGES.map((edge) => sizeNow().pad[edge] / unit);
}
// The ratio the artboard has without one of its own, the other way.
function turnedNow() {
  const { size } = h.layoutOf(patchBoard(h.live.doc, { size: { ...sizeNow(), aspect: null } }));
  return size.h / size.w;
}

const HALF = { cx: 0.5, cy: 0.5, w: 1, h: 0.5 };
const NARROW = { cx: 0.5, cy: 0.5, w: 0.2, h: 1 };
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };

const ON = {
  "a camera": () => h.applyTemplate(componentFromBuiltin({ id: "camera-screen" }), { exif: CANON }),
  "a camera, turned": () => {
    h.applyTemplate(componentFromBuiltin({ id: "camera-screen-stack" }), { exif: CANON });
    turnBoard();
  },
  "no frame, turned": () => {
    h.record(withMargins({ bottom: 0.2 }));
    turnBoard();
  },
};
// As the crop tool drags (useCropTool): the geometry it began with, with another crop on every move, and the
// document it began on.
function press() {
  const from = h.live.doc;
  const { geometry } = photoOf(from);
  return (crop) => h.apply((doc, { head }) => setCrop(doc, { ...geometry, crop }, { head, from }), { from });
}

// What a drag shows on its way and at its end: `units` as unitsNow, and the ratio, which is the
// photo's turned by then, or `ratio`.
function expectOnTheWay(move, units, ratio) {
  const now = () => {
    unitsNow().forEach((value, i) => expect(value, EDGES[i]).toBeCloseTo(units[i], 9));
    const { aspect } = sizeNow();
    if (aspect) expect(aspectRatioOf(aspect)).toBeCloseTo(ratio ?? turnedNow(), 9);
  };
  for (const crop of [NARROW, HALF, NARROW, WHOLE]) {
    move(crop);
    now();
  }
  h.commitCurrent();
  now();
}

describe.each(Object.keys(ON))("a drag of the crop on %s", (on) => {
  let move;
  let begun; // the units, and the ratio
  beforeEach(() => {
    ON[on]();
    begun = [unitsNow(), aspectRatioOf(sizeNow().aspect)];
    move = press();
    move(HALF);
  });

  it("alone goes on with the margins there are, and is back at them to the bit", () => {
    const { size } = boardOf(h.steps[h.index].doc);
    expectOnTheWay(move, begun[0]);
    expect(sizeNow()).toEqual(size);
  });

  // Around a camera those are worked out from the live document's. Without one they are what
  // the drag began with, as all is that the crop tool has no part in.
  it("with margins changed live in its middle goes on with these around a camera", () => {
    h.apply(withMargins({ top: 0.31 }));
    expect(sizeNow().pad.top).toBe(0.31);
    expectOnTheWay(move, frameOf(h.live.doc) ? unitsNow() : begun[0]);
  });

  it("with other margins made a step in its middle has those it began with, and its ratio", () => {
    h.record(withMargins({ top: 0.31, bottom: 0.44 }));
    expect(sizeNow().pad).toMatchObject({ top: 0.31, bottom: 0.44 });
    expectOnTheWay(move, ...begun);
  });
});

it.each(Object.keys(ON))("margins given with a crop, on %s, are those", (on) => {
  ON[on]();
  const pad = { top: 0.31, bottom: 0.44 };
  h.record((doc, how) => withMargins(pad)(withGeometry({ crop: HALF })(doc, how), how));
  expect(sizeNow().pad).toMatchObject(pad);
  if (sizeNow().aspect) expect(aspectRatioOf(sizeNow().aspect)).toBeCloseTo(turnedNow(), 9);
});
