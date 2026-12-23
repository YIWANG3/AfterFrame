// What is in groups that are seen through, on the stage's compositor: composed again for
// each thing that shows, and for nothing else; and wherever it is by then, the pixels it
// would have drawn there anew.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createLayerCompositor } from "./layerCompositor";
import { RESIZE_SETTLE_MS } from "./stageLattice";
import { createDefaultLayer, createOverlayLayer } from "../textState";
import { createTestHooks } from "../../../testing/createTestHooks";
import { SoftCanvas } from "../../../testing/softCanvas";
import { recorder } from "./testing/recordingContext";

afterEach(() => vi.unstubAllGlobals());

const G = { id: "g", opacity: 50 };
const node = (layer, ...within) => ({ id: layer.id, layer, ...(within.length && { within }) });
const createCompositor = (options) => createLayerCompositor({ isLoaded: () => true, now: () => 0, counts: createTestHooks().layerCounts(), ...options });

// ── By what it does ──────────────────────────────────────────────────────────

const W = 1920;
const H = 1080;
const text = (fields) => createDefaultLayer({ id: "t", text: "Hello", fontFamily: "Inter", fontSize: 64, x: 0.4, y: 0.55, ...fields });
const sticker = (fields) => ({ id: "s", type: "sticker", stickerPath: "/s.png", x: 0.45, y: 0.5, scale: 0.1, rotation: 0, opacity: 100, ...fields });
const px = (layer, dx, dy = 0) => ({ ...layer, x: layer.x + dx / W, y: layer.y + dy / H });

// A compositor on a target of W × H, all it is told written down (the target is c0).
function setup(options) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const target = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = target.getContext("2d");
  const pictures = new Map([["/s.png", r.picture("sticker", 64, 48)], ["/t.png", r.picture("other", 32, 32)]]);
  const comp = createCompositor({ pictures, ...options });
  const depth = {
    field: { canvas: Object.assign(document.createElement("canvas"), { width: 4, height: 4 }), fw: 4, fh: 4 },
    matrix: [W / 4, 0, 0, 0, H / 4, 0, 0, 0, 1], placement: [1, 0, -1, 0, 1, -1, 0, 0, 1], feather: 0.1, clip: null,
  };
  // A compose of `nodes`: what it said, and how many times it composed a group for it.
  const compose = (nodes, view = {}) => {
    const from = r.log.length;
    const before = comp.stats().groupComposes;
    comp.compose(ctx, nodes, { width: W, height: H, now: 0, ...view });
    const log = JSON.parse(JSON.stringify(r.log.slice(from)));
    return { log, composes: comp.stats().groupComposes - before, draws: drawnOnTarget(log), stats: comp.stats() };
  };
  return { r, ctx, comp, pictures, depth, compose, leaked: () => leftIn(r.log) };
}
const drawnOnTarget = (log) => log.filter(([on, method]) => on === "c0.ctx" && method === "drawImage").map(([, , ...rest]) => rest);
// The canvases of a log that were never let go of.
function leftIn(log) {
  const sizes = new Map();
  for (const [on, key, value] of log) if (key === "width" || key === "height") sizes.set(on, { ...sizes.get(on), [key]: value });
  return [...sizes].filter(([, { width, height }]) => width && height).map(([name]) => name);
}

describe("a group that is seen through, on the stage", () => {
  const under = text({ id: "under" });
  const over = sticker({ id: "over" });

  it("is drawn on a canvas of its own, that once as opaque as it is; what is in none, as ever", () => {
    const { compose } = setup();
    const { log, composes, draws, stats } = compose([node(text({ id: "below", y: 0.2 })), node(under, G), node(over, G), node(text({ id: "above", y: 0.8 }))]);
    expect(composes).toBe(1);
    expect(draws).toHaveLength(3);
    const [, [canvas]] = draws;
    const at = log.findIndex(([on, method, image]) => on === "c0.ctx" && method === "drawImage" && image === canvas);
    expect(log.slice(at - 2, at + 2).map(([on, key, value]) => [on, key, value])).toEqual([
      ["c0.ctx", "save", undefined], ["c0.ctx", "globalAlpha", 0.5], ["c0.ctx", "drawImage", canvas], ["c0.ctx", "restore", undefined],
    ]);
    expect(log.filter(([on, method]) => on === `${canvas}.ctx` && method === "drawImage")).toHaveLength(2);
    expect(log.filter(([on, key]) => on === `${canvas}.ctx` && key === "imageSmoothingQuality").at(-1)[2]).toBe("high");
    expect(stats.nodes.map(({ id, drawn }) => [id, drawn])).toEqual([["below", true], ["under", true], ["over", true], ["above", true]]);
  });

  it("leaves no trace of there being groups where there is none", () => {
    const { compose, comp } = setup();
    const { log, composes } = compose([node(under), node(over)]);
    expect([composes, log.filter(([, method]) => method === "clearRect")]).toEqual([0, []]);
    expect(comp.stats().groupComposes).toBe(0);
  });

  const within = [G, { id: "in", opacity: 80 }];
  const CHANGES = {
    "its opacity": [{ opacity: 40 }],
    "its angle": [{ rotation: 10 }],
    "its place among the others": [{ x: 0.41 }],
    "its background": [{ bgMode: "solid", bgColor: "#ff0000" }],
    "its background's opacity": [{ bgMode: "solid", bgOpacity: 40 }, { bgMode: "solid", bgOpacity: 50 }],
    "its words": [{ text: "Hallo" }],
    "its size": [{ fontSize: 70 }],
  };
  for (const [name, [to, from = {}]] of Object.entries(CHANGES)) {
    it(`is composed again, once, for what is in it: ${name}`, () => {
      const { compose } = setup();
      const nodes = (fields) => [node(over, ...within), node(text({ id: "under", ...fields }), ...within)];
      expect(compose(nodes(from)).composes).toBe(1);
      expect(compose(nodes(from)).composes).toBe(0);
      expect(compose(nodes(to)).composes).toBe(1);
      expect(compose(nodes(to)).composes).toBe(0);
    });
  }

  it("is composed again for another order, a thing in another of its groups, one taken out, a group in it as opaque as it was not", () => {
    const { compose } = setup();
    const inner = { id: "in", opacity: 80 };
    compose([node(under, G, inner), node(over, G, inner)]);
    for (const nodes of [
      [node(over, G, inner), node(under, G, inner)],
      [node(over, G), node(under, G, inner)],
      [node(over, G), node(under, G, { ...inner, opacity: 79 })],
      [node(over, G), node(under, G, { ...inner, opacity: 79 }, { id: "deeper", opacity: 10 })],
      [node(over, G)],
    ]) {
      expect(compose(nodes).composes).toBe(1);
      expect(compose(nodes).composes).toBe(0);
    }
  });

  it("is composed again for another picture of a sticker, and for the same one come again", () => {
    const { compose, comp } = setup();
    compose([node(over, G), node(under, G)]);
    expect(compose([node({ ...over, stickerPath: "/t.png" }, G), node(under, G)]).composes).toBe(1);
    comp.pictureLoaded("/t.png");
    expect(compose([node({ ...over, stickerPath: "/t.png" }, G), node(under, G)]).composes).toBe(1);
  });

  it("is composed again for a wash in it: its size, its colour; not for where it is with the rest", () => {
    const { compose } = setup();
    const wash = createOverlayLayer({ id: "wash" });
    const nodes = (fields, by = 0) => [node({ ...wash, ...fields }, G), node(px(under, by), G)];
    const rect = (width, by = 0) => ({ overlayRect: { x: 0.1 + by / W, y: 0.1, width, height: 0.5 } });
    compose(nodes(rect(0.5)));
    expect(compose(nodes(rect(0.6))).composes).toBe(1);
    expect(compose(nodes({ ...rect(0.6), opacity: 33 })).composes).toBe(1);
    expect(compose(nodes({ ...rect(0.6, 24), opacity: 33 }, 24)).composes).toBe(0);
  });

  it("is drawn again as it was for its own opacity, and moved by whole px, a pan or a drag: nothing made, nothing drawn but it", () => {
    const { compose } = setup();
    const nodes = (group, by = [0, 0]) => [node(px(under, ...by), group, within[1]), node(px(over, ...by), group)];
    const first = compose(nodes(G));
    const [[canvas, x, y]] = first.draws;
    const boxes = ({ stats }) => stats.nodes.map(({ box, at }) => [box.x, box.y, ...at]);
    for (const [again, dx, dy] of [
      [compose(nodes({ ...G, opacity: 20 })), 0, 0],
      [compose(nodes(G, [30, -12])), 30, -12],
      [compose(nodes(G, [30, -12]), { x: -100, y: 7 }), -70, -5],
    ]) {
      expect(again.composes).toBe(0);
      expect(again.draws).toEqual([[canvas, x + dx, y + dy]]);
      expect(again.log.filter(([on]) => on !== "c0.ctx")).toEqual([]);
      expect(again.stats).toMatchObject({ settled: true, stillIn: 0 });
      // And each thing in it is said to be where it is drawn.
      const moved = boxes(first).map((at) => at.map((v, i) => expect.closeTo(v + (i % 2 ? dy : dx), 6)));
      expect(boxes(again)).toEqual(moved);
      expect(again.stats.nodes.every(({ drawn }) => drawn)).toBe(true);
    }
  });

  it("says where a thing is that took another's place, the same but for its id", () => {
    const { compose } = setup();
    const { stats } = compose([node(under, G), node(over, G)]);
    const again = compose([node({ ...under, id: "another" }, G), node(over, G)]);
    expect(again.composes).toBe(0);
    expect(again.stats.nodes[0]).toEqual({ ...stats.nodes[0], id: "another" });
  });

  it("moved by a part of a px, waits as it is until it has stood still, then is composed once where it is", () => {
    const { compose } = setup();
    const nodes = (by) => [node(px(under, by), G), node(px(over, by), G)];
    const [[canvas, x, y]] = compose(nodes(0)).draws;
    const moving = [[0.4, 0, 0], [3.3, 40, 3], [7.7, 100, 8]];
    for (const [by, now, at] of moving) {
      const { composes, draws, stats } = compose(nodes(by), { now });
      expect([composes, draws]).toEqual([0, [[canvas, x + at, y]]]);
      expect(stats).toMatchObject({ settled: false, stillIn: RESIZE_SETTLE_MS });
    }
    // Drawn again meanwhile where it is: as long to wait as is left from when it last moved.
    expect(compose(nodes(7.7), { now: 130 }).stats).toMatchObject({ settled: false, stillIn: RESIZE_SETTLE_MS - 30, groupComposes: 1 });
    const still = compose(nodes(7.7), { now: 100 + RESIZE_SETTLE_MS });
    expect([still.composes, still.stats.settled, still.stats.stillIn]).toEqual([1, true, 0]);
    expect(compose(nodes(7.7), { now: 1000 }).composes).toBe(0);
    // A px on from there it is where it would be drawn: at once.
    expect(compose(nodes(8.7), { now: 1001 }).stats).toMatchObject({ settled: true, groupComposes: 2 });
  });

  it("with a thing behind the subject, is composed once a move, and what hides that made once", () => {
    const { compose, depth, comp } = setup();
    const nodes = (by) => [node(px({ ...under, zPosition: 0.5 }, by), G), node(px(over, by), G)];
    compose(nodes(0), { depth });
    for (const by of [1, 2, 3.5]) {
      const { composes, stats } = compose(nodes(by), { depth });
      expect([composes, stats.settled]).toEqual([1, true]);
    }
    expect(comp.stats().occlusionBuilds).toBe(4);
    // Farther back, and with the depth elsewhere: hidden by more of it, or other of it.
    const back = [node({ ...under, zPosition: 0.4 }, G), node(over, G)];
    expect(compose(back, { depth }).composes).toBe(1);
    expect(compose(back, { depth: { ...depth, matrix: [W / 5, 0, 0, 0, H / 5, 0, 0, 0, 1] } }).composes).toBe(1);
    expect(comp.occlusionOf("under")).not.toBe(null);
  });

  it("two the same behind the subject, one where the other was: each is drawn", () => {
    const { compose, depth } = setup();
    const at = (id, x) => node({ ...under, id, x, zPosition: 0.5 }, G);
    compose([at("a", 0.3), at("b", 0.6)], { depth });
    const { stats, log, draws } = compose([at("a", 0.5), at("b", 0.3)], { depth });
    expect(stats.nodes.map(({ drawn }) => drawn)).toEqual([true, true]);
    expect(log.filter(([on, method]) => on === `${draws[0][0]}.ctx` && method === "drawImage")).toHaveLength(2);
  });

  it("holds what comes on the target with it, and is composed again for a thing that was not made till then", () => {
    const { compose } = setup();
    const wide = { ...over, scale: 0.6 };
    const by = (dx) => [node(px(wide, dx), G), node(px({ ...wide, id: "turned", rotation: 5 }, dx), G)];
    const [[canvas, x, y]] = compose(by(-1300)).draws;
    expect(x).toBeLessThan(-1000);
    expect(compose(by(-100))).toMatchObject({ composes: 0, draws: [[canvas, x + 1200, y]] });
    // One far off is not drawn there: it is once some of it is on the target.
    const far = (dx) => [node(px(under, dx), G), node(px({ ...over, x: 1.2 }, dx), G)];
    expect(compose(far(0)).stats.nodes.map(({ drawn }) => drawn)).toEqual([true, false]);
    expect(compose(far(-700)).composes).toBe(1);
  });

  it("is composed again as what is in it is made: from the picture it had, stretched, then from its own", () => {
    const { compose } = setup();
    const nodes = (scale) => [node({ ...over, scale }, G), node(under, G)];
    const hold = new Set(["over"]);
    compose(nodes(0.1));
    const held = compose(nodes(0.3), { hold });
    expect([held.composes, held.stats.settled]).toEqual([1, false]);
    const [[canvas]] = held.draws;
    expect(held.log.find(([on, key]) => on === canvas && key === "width")[2]).toBeGreaterThanOrEqual(0.3 * W);
    expect(compose(nodes(0.3), { hold }).composes).toBe(0);
    const made = compose(nodes(0.3));
    expect([made.composes, made.stats.settled]).toEqual([1, true]);
  });

  it("with a thing past its cap in it, is composed again as its piece is; the two wait for the same stillness", () => {
    const { compose } = setup({ pieces: true });
    const big = text({ id: "big", text: "Hello\nHello\nHello", fontSize: 2000, x: 0.5, y: 0.5 });
    const area = { x: 100, y: 50, width: 1200, height: 700 };
    const at = (x, now) => compose([node(big, G), node(over, G)], { area, x, now });
    const first = at(0, 0);
    expect([first.composes, first.stats.settled]).toEqual([1, true]);
    // Panned within the piece's margin: the canvas holds that too.
    const within = at(-200, 16);
    expect([within.composes, within.stats.settled]).toEqual([0, true]);
    expect(within.stats.nodes[0]).toMatchObject({ cut: true, piece: { x: first.stats.nodes[0].piece.x - 200 } });
    // Past it: once with its stand-in, as it was while that goes on, once with its new piece.
    expect(at(-700, 32)).toMatchObject({ composes: 1, stats: { stillIn: RESIZE_SETTLE_MS, pieceRasters: 1 } });
    expect(at(-700.5, 48)).toMatchObject({ composes: 0, stats: { stillIn: RESIZE_SETTLE_MS, pieceRasters: 1 } });
    expect(at(-700.5, 48 + RESIZE_SETTLE_MS)).toMatchObject({ composes: 1, stats: { stillIn: 0, pieceRasters: 2, settled: true } });
  });

  it("keeps the pictures of what is in it while it is drawn as it was; its canvas is not counted with them", () => {
    const { compose, comp } = setup({ maxBytes: 1 });
    const loose = setup({ maxBytes: 1 });
    loose.compose([node(under), node(over)]);
    compose([node(under, G), node(over, G)]);
    expect(comp.stats().bytes).toBe(loose.comp.stats().bytes);
    const { rasters } = comp.stats();
    for (let i = 1; i < 4; i += 1) expect(compose([node(px(under, i), G), node(px(over, i), G)]).composes).toBe(0);
    expect(comp.stats().rasters).toBe(rasters);
  });

  describe("its canvas", () => {
    const inner = { id: "in", opacity: 80 };
    const inBoth = [node(under, G, inner), node(over, G)];

    it("is one for as long as it is there, another size only where it has to be", () => {
      const { compose } = setup();
      const [[canvas]] = compose(inBoth).draws;
      const turned = compose([node({ ...under, opacity: 30 }, G, inner), node(over, G)]);
      expect(turned.draws[0][0]).toBe(canvas);
      expect(turned.log.filter(([, key]) => key === "width")).toEqual([]);
      const wider = compose([node({ ...under, x: 0.2 }, G, inner), node(over, G)]);
      expect(wider.draws[0][0]).toBe(canvas);
      expect(new Set(wider.log.filter(([, key]) => key === "width").map(([on]) => on)).size).toBe(2);
    });

    for (const [name, then] of Object.entries({
      "is opaque, or taken apart": ({ compose }) => compose([node(under), node(over)]),
      "is deleted": ({ compose }) => compose([]),
      "is off the target, all of it": ({ compose }) => compose([node(px(under, 9000), G, inner), node(px(over, 9000), G)]),
    })) {
      it(`is let go of once it ${name}`, () => {
        const s = setup();
        s.compose([node(under), node(over)]);
        const before = s.leaked();
        s.compose(inBoth);
        expect(s.leaked()).toHaveLength(before.length + 2);
        then(s);
        // The pictures of what was in it may be kept, and are the same ones.
        expect(s.leaked().filter((canvas) => !before.includes(canvas))).toEqual([]);
      });
    }

    it("is let go of with everything else", () => {
      const s = setup();
      const before = s.leaked();
      s.compose(inBoth);
      s.comp.dispose();
      expect(s.leaked()).toEqual(before);
      // And is composed anew after.
      expect(s.compose(inBoth).composes).toBe(1);
    });

    it("is let go of where what is in it cannot be drawn, and composed anew the next time", () => {
      const s = setup();
      s.compose([node(under), node(over)]);
      const before = s.leaked();
      s.compose(inBoth);
      const bgColor = { toString() { throw new Error("no such colour"); } };
      expect(() => s.compose([node(over, G), node({ ...under, bgMode: "solid", bgColor }, G, inner)])).toThrow("no such colour");
      expect(s.leaked().filter((canvas) => !before.includes(canvas))).toEqual([]);
      expect(s.compose(inBoth).composes).toBe(1);
    });
  });

  describe("larger than a canvas may be", () => {
    const wash = createOverlayLayer({ id: "wash", overlayRect: { x: 0, y: 0, width: 1, height: 1 } });
    const nodes = (layer = under) => [node(wash, G), node(layer, G)];
    const area = { x: 0, y: 0, width: W, height: H };
    const view = { width: 8 * W, height: 8 * H, area };

    it("has what is on the target and some way about it: composed again once that is not all there is there", () => {
      const { compose } = setup();
      const first = compose(nodes(), { ...view, x: -4000, y: -4000 });
      expect(first.composes).toBe(1);
      const [[canvas, x, y]] = first.draws;
      expect([x, y]).toEqual([-256, -256]);
      const size = ["width", "height"].map((side) => first.log.filter(([on, key]) => on === canvas && key === side).at(-1)[2]);
      expect(size).toEqual([W + 512, H + 512]);
      expect(compose(nodes(), { ...view, x: -4256, y: -4000 }).composes).toBe(0);
      expect(compose(nodes(), { ...view, x: -4257, y: -4000 }).composes).toBe(1);
      // It ends where the group does: nothing is missing past that.
      const corner = compose(nodes(), { ...view, x: 100, y: 100 });
      expect(corner.draws[0].slice(1)).toEqual([98, 98]);
      expect(compose(nodes(), { ...view, x: 300, y: 300 }).composes).toBe(0);
    });

    it("waits there too for a part of a px, but not where it does not reach", () => {
      const { compose } = setup();
      compose(nodes(), { ...view, x: -4000, y: -4000 });
      expect(compose(nodes(), { ...view, x: -4000.5, y: -4000 }).stats).toMatchObject({ stillIn: RESIZE_SETTLE_MS, groupComposes: 1 });
      expect(compose(nodes(), { ...view, x: -4300.5, y: -4000 }).stats).toMatchObject({ stillIn: 0, groupComposes: 2, settled: true });
    });
  });
});

// ── By its pixels ────────────────────────────────────────────────────────────

describe("a group that is seen through, by its pixels", () => {
  const w = 72;
  const h = 48;
  const colours = { red: "#ff2010", green: "#10e040", blue: "#2040ff" };
  // A sticker of one colour with a corner of another: its angle and place are seen.
  function pictureOf(colour) {
    const canvas = new SoftCanvas(12, 8);
    const c = canvas.getContext("2d");
    c.fillStyle = colour;
    c.fillRect(0, 0, 12, 8);
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 4, 3);
    return Object.assign(canvas, { complete: true, naturalWidth: 12, naturalHeight: 8 });
  }
  const at = (id, x, y, fields) => ({ id, type: "sticker", stickerPath: id, x: x / w, y: y / h, scale: 24 / w, rotation: 0, opacity: 100, ...fields });
  const by = (dx, dy) => (layer) => ({ ...layer, x: layer.x + dx / w, y: layer.y + dy / h });

  function setupPixels() {
    vi.stubGlobal("document", { createElement: () => new SoftCanvas() });
    const pictures = new Map(Object.entries(colours).map(([id, colour]) => [id, pictureOf(colour)]));
    const comp = createCompositor({ pictures });
    const field = { canvas: new SoftCanvas(6, 4), fw: 6, fh: 4 };
    // Near on the right.
    const c = field.canvas.getContext("2d");
    c.fillStyle = "#202020";
    c.fillRect(0, 0, 6, 4);
    c.fillStyle = "#e0e0e0";
    c.fillRect(3, 0, 3, 4);
    const depth = { field, matrix: [w / 6, 0, 0, 0, h / 4, 0, 0, 0, 1], placement: [1, 0, -1, 0, 1, -1, 0, 0, 1], feather: 0.1, clip: null };
    const target = () => {
      const canvas = new SoftCanvas(w, h);
      canvas.getContext("2d").fillStyle = "#808080";
      canvas.getContext("2d").fillRect(0, 0, w, h);
      return canvas;
    };
    const drawn = (nodes, view) => {
      const canvas = target();
      comp.compose(canvas.getContext("2d"), nodes, { width: w, height: h, now: 0, ...view });
      return canvas.pixels;
    };
    // The same without groups: each thing drawn by itself by a compositor of its own, a
    // group's (`{ opacity, of }`) on a canvas the target's size, and that at its opacity.
    const byHand = (parts, view, canvas = target()) => {
      const ctx = canvas.getContext("2d");
      for (const part of parts) {
        if (part.of) {
          const own = new SoftCanvas(w, h);
          byHand(part.of, view, own);
          ctx.save();
          ctx.globalAlpha = part.opacity / 100;
          ctx.drawImage(own, 0, 0);
          ctx.restore();
        } else {
          createCompositor({ pictures }).compose(ctx, [node(part)], { width: w, height: h, now: 0, ...view });
        }
      }
      return canvas.pixels;
    };
    return { comp, depth, drawn, byHand };
  }

  it("two that overlap in it are as deep where they do as either alone", () => {
    const { drawn } = setupPixels();
    const pixels = drawn([node(at("red", 30, 24), G), node(at("green", 38, 24), G)]);
    const colourAt = (x, y) => [...pixels.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)];
    // Half of the grey under it, and half of the one over the other.
    expect(colourAt(40, 28)).toEqual([72, 176, 96].map((v) => expect.closeTo(v, -0.5)));
    expect(colourAt(47, 28)).toEqual(colourAt(40, 28));
    expect(colourAt(22, 28)).toEqual([192, 80, 72].map((v) => expect.closeTo(v, -0.5)));
  });

  // Each state of one stage after another: the groups' canvases kept from one to the next.
  const inner = { id: "in", opacity: 70 };
  const [red, green, blue] = [at("red", 22, 22), at("green", 28, 26, { rotation: 30, opacity: 80 }), at("blue", 34, 20)];
  const grouped = (move, group = G) => [node(at("red", 52, 16)), node(move(red), group), node(move(green), group, inner), node(move(blue), group, inner), node(at("green", 46, 38))];
  const parts = (move, group = G) => [at("red", 52, 16), { opacity: group.opacity, of: [move(red), { opacity: 70, of: [move(green), move(blue)] }] }, at("green", 46, 38)];

  it("is, dragged half off the target and back in, dimmed, panned, what it is drawn as there anew", () => {
    const { comp, drawn, byHand } = setupPixels();
    for (const [move, group, view] of [
      [by(-20, 6)], [by(3, -14)], [by(3, -14), { ...G, opacity: 15 }], [by(3, -14), G, { x: 11, y: 4 }],
    ]) expect(drawn(grouped(move, group), view)).toEqual(byHand(parts(move, group), view));
    expect(comp.stats().groupComposes).toBe(1);
  });

  it("is, moved by a part of a px, where it was by whole px, and once still, where it is", () => {
    const { comp, drawn, byHand } = setupPixels();
    drawn(grouped(by(0, 0)));
    const anew = byHand(parts(by(5.4, 0)));
    expect(drawn(grouped(by(5.4, 0)), { now: 10 })).toEqual(byHand(parts(by(5, 0))));
    expect(anew).not.toEqual(byHand(parts(by(5, 0))));
    expect(comp.stats().groupComposes).toBe(1);
    expect(drawn(grouped(by(5.4, 0)), { now: 10 + RESIZE_SETTLE_MS })).toEqual(anew);
    expect(comp.stats().groupComposes).toBe(2);
  });

  it("is, with a thing in it behind the subject, what it is drawn as there anew, wherever it goes", () => {
    const { comp, depth, drawn, byHand } = setupPixels();
    const behind = { ...blue, zPosition: 0.5 };
    const nodes = (move) => [node(move(red), G), node(move(behind), G, inner)];
    const hidden = (move) => [{ opacity: 50, of: [move(red), { opacity: 70, of: [move(behind)] }] }];
    for (const move of [by(0, 0), by(7, 3), by(20.6, 0), by(-4, 10)]) expect(drawn(nodes(move), { depth })).toEqual(byHand(hidden(move), { depth }));
    expect(byHand(hidden(by(7, 3)), { depth })).not.toEqual(byHand(hidden(by(7, 3))));
    expect(comp.stats().groupComposes).toBe(4);
  });
});
