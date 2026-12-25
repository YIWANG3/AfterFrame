// What follows from a command of the photo's or the canvas's (editHistory.js follow) is what
// v1's whole state in its place has follow (transition.writeState): two histories in step, the
// one given states and the other commands. It goes with v1's states.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { carriedNodes, carryCrop } from "../state/cropGestures";
import { rotateArtboard } from "./artboardCommands";
import { setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { shapeChange } from "./carriedCrop";
import { boardOf, photoOf, setNodeFields } from "./commands";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { frameOf } from "./frameCommands";
import { isOnOriginal, switchSource, takeSource } from "./photoSources";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE, cloneState } from "./testing/v1Edit";
import { createDefaultLayer } from "../textState";

const S1 = { w: 6048, h: 4024 };
const RENDITIONS = [S1, { w: 4400, h: 3300 }, { w: 1620, h: 1080 }];
const EXIF_OF = EXIF["Canon R5"];
// The photo's own, and those of the pictures made of it.
const EXIFS = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`s${i + 1}`, [EXIF_OF, EXIF["Sony α7C II"], EXIF.none][i % 3]]));
const ENV = { ...envOf(EXIF_OF), version: 1, exif: EXIFS };
const PICTURE = (at) => ({ s1: RENDITIONS[at], source: { assetId: 1, path: `/${at}.jpg` } });

beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
afterAll(() => vi.unstubAllGlobals());

function create() {
  const zoom = { is: { zoom: 1 } };
  const history = createEditHistory({ get: () => zoom.is, set: (next) => { zoom.is = next; } }, { env: () => ENV });
  history.setPhoto(PICTURE(0));
  history.setBaseline(BASE_STATE);
  history.record(BASE_STATE, { zoom: 1 });
  return { history, zoomOf: () => zoom.is.zoom };
}

const canvasWith = (state, patch) => ({ ...state, canvas: { ...state.canvas, ...patch } });

// A change of the photo or the canvas: v1's state from the one there is, and the command.
const CHANGES = {
  margins: (pad) => [(s) => canvasWith(s, { pad: { ...s.canvas.pad, ...pad } }), (doc, head) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head)],
  ratio: (aspect) => [(s) => canvasWith(s, { aspect }), (doc, head) => setRatio(doc, aspect, head)],
  fill: (color) => [(s) => canvasWith(s, { bg: color && { mode: "solid", color } }), (doc, head) => setFill(doc, color && { kind: "solid", color }, head)],
  style: (photo) => [(s) => canvasWith(s, { photo }), (doc, head) => setPhotoStyle(doc, photo, head)],
  lut: (lut) => [(s) => ({ ...s, lut }), (doc, head) => setLut(doc, lut, head)],
  geometry: (patch) => [(s) => ({ ...s, ...patch }), (doc, head) => setCrop(doc, geometryWith(photoOf(doc).geometry, patch), { head })],
};

// What the crop tool changes of a geometry, said as v1's state says it.
function geometryWith(geometry, patch) {
  const { normalizedCrop: _box, ...turns } = legacyFromGeometry(geometry);
  return geometryOf({ ...turns, crop: geometry.crop, ...patch });
}
const geometryOf = ({ crop: { cx, cy, w, h }, ...turns }) => ({ ...geometryFromLegacy({ ...turns, normalizedCrop: null }), crop: { cx, cy, w, h } });

/** The two histories, each given every edit its own way. */
function pair() {
  const [v1, now] = [create(), create()];
  const both = (act) => [v1, now].forEach(({ history }) => act(history));
  let rendition = 0;
  let drag = null; // [the state it began with, its geometry, the documents it began on]
  const press = () => {
    drag = [cloneState(v1.history.state), photoOf(now.history.live.doc).geometry, v1.history.live.doc, now.history.live.doc];
  };
  const write = (how, [state, command], options) => {
    v1.history[how](state(v1.history.state), options);
    now.history[how]((doc, { head }) => command(doc, head), options);
  };
  return {
    v1, now, both, write, press,
    move(patch, options) {
      const [state, geometry, fromV1, from] = drag;
      v1.history.apply({ ...state, ...patch }, { ...options, from: fromV1 });
      now.history.apply((doc, { head }) => setCrop(doc, geometryWith(geometry, patch), { head, from }), { ...options, from });
    },
    // The crop carried over to another rendition of the photo (useCarriedCrop). A drag goes
    // on from there (useCropTool).
    carry(at) {
      const [was, is] = [rendition, at].map((i) => ({ width: RENDITIONS[i].w / 4, height: RENDITIONS[i].h / 4 }));
      const mapNode = carriedNodes(was, is, true);
      const by = shapeChange(was, is, true) ?? [1, 1];
      const mapState = (state) => carryCrop(state, was, is, true);
      const state = mapState(v1.history.state);
      v1.history.mapHistory(mapState, mapNode, by);
      v1.history.apply(state, { stash: false, carried: true });
      const mapGeometry = (geometry) => {
        const { normalizedCrop: _box, ...turns } = legacyFromGeometry(geometry);
        return geometryOf(carryCrop({ ...turns, crop: geometry.crop }, was, is, true));
      };
      const geometry = mapGeometry(photoOf(now.history.live.doc).geometry);
      now.history.mapHistory({ mapGeometry, mapNode, by });
      now.history.apply((doc, { head }) => setCrop(doc, geometry, { head, carried: true }), { stash: false, carried: true });
      both((history) => history.setPhoto(PICTURE(at)));
      rendition = at;
      press();
    },
  };
}

// The end of a drag with another edit in its middle writes a ratio in numbers as it is, where
// v1's state can only say it in words.
function inWords(doc) {
  const { size } = boardOf(doc);
  if (!size.aspect || typeof size.aspect === "string") return doc;
  const said = { ...size, aspect: `${size.aspect.w}:${size.aspect.h}` };
  return { ...doc, artboards: doc.artboards.map((board) => (board.size === size ? { ...board, size: said } : board)) };
}
const readOf = ({ history, zoomOf }) => ({
  live: inWords(history.live.doc), steps: history.steps.map(({ doc }) => inWords(doc)), index: history.index, zoom: zoomOf(),
});

// The same numbers in every run.
function randomOf(seed) {
  let at = seed;
  const random = () => {
    at = (Math.imul(at ^ (at >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return ((at ^ (at >>> 13)) >>> 0) / 2 ** 32;
  };
  const between = (from, to) => from + random() * (to - from);
  return { random, between, one: (of) => of[Math.floor(random() * of.length)] };
}

describe("the margins of a frame around a camera, and a ratio that is the photo's turned", () => {
  const HALF = { crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.5 } };
  const NARROW = { crop: { cx: 0.5, cy: 0.5, w: 0.2, h: 1 } };
  const PAD = { top: 0.31, bottom: 0.44 };

  // Which document has the margins the state of the drag gives.
  const HAVING = {
    "the live one": () => {},
    "the step's, and not the live one": ({ write }) => write("apply", CHANGES.margins({ top: 0.31 })),
    "the one the drag began on alone": ({ write }) => write("record", CHANGES.margins(PAD)),
  };
  const ON = {
    "a camera": ({ both }) => both((history) => history.applyTemplate(componentFromBuiltin({ id: "camera-screen" }), { exif: EXIF_OF })),
    "a camera, turned": ({ both }) => both((history) => {
      history.applyTemplate(componentFromBuiltin({ id: "camera-screen-stack" }), { exif: EXIF_OF });
      history.command((doc) => rotateArtboard(doc, history.layoutOf(doc)));
    }),
    "no frame, turned": ({ both, write }) => {
      write("record", CHANGES.margins({ bottom: 0.2 }));
      both((history) => history.command((doc) => rotateArtboard(doc, history.layoutOf(doc))));
    },
  };
  const cases = Object.keys(ON).flatMap((on) => Object.keys(HAVING).map((having) => [on, having]));

  it.each(cases)("on %s, with margins %s has", (on, having) => {
    const edits = pair();
    ON[on](edits);
    const begun = boardOf(edits.now.history.live.doc).size;
    edits.press();
    edits.move(HALF);
    HAVING[having](edits);
    for (const patch of [NARROW, HALF, { ...NARROW, freeAngle: 3 }, { crop: BASE_STATE.crop }]) {
      edits.move(patch, { stash: false });
      expect(readOf(edits.now)).toEqual(readOf(edits.v1));
    }
    // As the drag began, or it would hold where nothing followed at all.
    if (having === "the live one") expect(boardOf(edits.now.history.live.doc).size.pad).toEqual(begun.pad);
    edits.both((history) => history.commitCurrent());
    expect(readOf(edits.now)).toEqual(readOf(edits.v1));
  });

  it.each(Object.keys(ON))("on %s, with margins none of them has: the user's", (on) => {
    const edits = pair();
    ON[on](edits);
    const [cropState, crop] = CHANGES.geometry(HALF);
    const [padState, pad] = CHANGES.margins(PAD);
    edits.write("record", [(state) => padState(cropState(state)), (doc, head) => pad(crop(doc, head), head)]);
    expect(readOf(edits.now)).toEqual(readOf(edits.v1));
    expect(boardOf(edits.now.history.live.doc).size.pad).toMatchObject(PAD);
  });
});

describe("any edits, one after the other", () => {
  const TEMPLATES = ["camera-screen", "camera-screen-stack", "bar-id"];

  function editAny({ random, between, one }, edits, seen) {
    const { both, write } = edits;
    const crop = () => {
      const [w, h] = [between(0.1, 0.9), between(0.1, 0.9)];
      return { cx: between(w / 2, 1 - w / 2), cy: between(h / 2, 1 - h / 2), w, h };
    };
    const change = () => one([
      () => CHANGES.margins({ [one(["top", "right", "bottom", "left"])]: one([0, 0.1, between(0, 0.6)]) }),
      () => CHANGES.ratio(one([null, "1:1", "4:5", "9:16"])),
      () => CHANGES.fill(one([null, "#ffffff", "#112233"])),
      () => CHANGES.style(one([null, { radius: 3, shadow: 4 }, { radius: 12, shadow: 0 }])),
      () => CHANGES.lut(one([null, { id: "a", name: "A", strength: 0.4 }, { id: "b", name: "B", strength: between(0, 1) }])),
      () => CHANGES.geometry(one([{ crop: crop() }, { crop: BASE_STATE.crop }, { aspectKey: one(["free", "1:1"]) }])),
    ])();
    const others = {
      live: () => write("apply", change()),
      release: () => both((history) => history.commitCurrent()),
      step: () => write("record", change()),
      undo: () => both((history) => history.undo()),
      redo: () => both((history) => history.redo()),
      passed: () => write("browse", CHANGES.lut({ id: one(["x", "y"]), name: "X", strength: 1 })),
      template: () => {
        const id = one(TEMPLATES);
        both((history) => history.applyTemplate(componentFromBuiltin({ id }), { exif: EXIF_OF }));
      },
      frameless: () => both((history) => history.removeFrame()),
      hidden: () => both((history) => history.command((doc) => {
        const frame = frameOf(doc);
        return frame ? setNodeFields(doc, frame.id, { visible: !frame.visible }) : doc;
      })),
      // One the app does not have: which is in its place goes by the photo's EXIF.
      unknownCamera: () => both((history) => history.command((doc) => {
        const frame = frameOf(doc);
        const mockup = frame?.params.mockup;
        return mockup ? setNodeFields(doc, frame.id, { params: { ...frame.params, mockup: { ...mockup, id: "gone" } } }) : doc;
      })),
      side: () => {
        const change = one([(geometry) => turnGeometry(geometry, 1), (geometry) => mirrorGeometry(geometry, "h")]);
        both((history) => history.recordGeometry(change(photoOf(history.live.doc).geometry)));
      },
      picture: () => {
        const [isNew, isBack, s1Aspect] = [random() < 0.4, random() < 0.5, between(0.6, 2.4)];
        both((history) => {
          const sid = history.live.doc.sources.s2 && !isNew ? null : history.newSid();
          history.changeSource((doc) => {
            if (isBack) return switchSource(doc, "s1");
            if (!sid) return switchSource(doc, "s2");
            return takeSource(doc, { sid, source: { assetId: null, path: `/${sid}.png`, s1Aspect }, via: "repaint", at: "2026-12-24T09:00:00.000Z" });
          });
        });
      },
      rendition: () => {
        if (isOnOriginal(edits.now.history.live.doc)) edits.carry(Math.floor(random() * RENDITIONS.length));
      },
      turned: () => both((history) => history.command((doc) => rotateArtboard(doc, history.layoutOf(doc)))),
      text: () => {
        const [id, x, y] = [`t${Math.floor(random() * 1e9)}`, between(0.1, 0.9), between(0.1, 0.9)];
        both((history) => history.commitLayers([...history.layers, createDefaultLayer({ id, text: "a", x, y })]));
      },
    };
    const doOne = (names) => {
      const name = one(names);
      seen[name] = (seen[name] ?? 0) + 1;
      others[name]();
    };
    if (random() < 0.35) {
      seen.drag = (seen.drag ?? 0) + 1;
      edits.press();
      edits.move({ crop: crop() });
      if (random() < 0.6) doOne(["undo", "redo", "live", "step", "template", "turned", "side", "picture", "rendition"]);
      for (let i = 0; i < 2; i += 1) edits.move({ crop: crop() }, { stash: false, zoom: between(1, 3) });
      if (random() < 0.8) others.release();
    } else doOne(["live", "live", "release", "step", "step", "undo", "undo", "redo", "passed", "template", "frameless", "hidden", "unknownCamera", "turned", "side", "text", "picture", "rendition"]);
  }

  // A thousand of them, in twenty edits.
  it.each(Array.from({ length: 20 }, (_, seed) => seed + 1))("make the same documents and steps, of seed %i", (seed) => {
    const edits = pair();
    const random = randomOf(seed * 7919);
    const seen = {};
    for (let i = 0; i < 50; i += 1) {
      editAny(random, edits, seen);
      const [was, is] = [readOf(edits.v1), readOf(edits.now)];
      expect(is.live, `edit ${i}`).toEqual(was.live);
      expect([is.index, is.steps.length, is.zoom], `edit ${i}`).toEqual([was.index, was.steps.length, was.zoom]);
    }
    expect(readOf(edits.now)).toEqual(readOf(edits.v1));
    for (const { doc } of edits.now.history.steps) expect(validateDoc(doc)).toEqual([]);
    expect(Object.keys(seen).length).toBeGreaterThan(8);
  });
});
