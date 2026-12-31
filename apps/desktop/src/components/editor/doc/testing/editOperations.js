// Everything the editor's tools do to the history, and what they can do at a bad moment,
// as operations at random, for the test that runs long edits of them
// (editHistory.sequences.test.js). Each is made by the command its tool makes it by, but that
// groups are made and undone by hand, as any a saved edit can have (hidden, seen through, empty).
// What holds after each of them is held against what is worked out anew of the document. Only
// tests import this.

import { aspectWords } from "../../../../../shared/aspectRatios.mjs";
import { DEFAULT_FEATHER, LAYER_SIZE_FIELDS, createGroup, deepFreeze, docEquals, isShape, isWash, validateDoc, valueEquals } from "../../../../../shared/editDocument.mjs";
import { cropFits, d4Dims, d4FromLegacy, d4ToLegacy, mirrorGeometry, turnGeometry } from "../../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import { MOCKUPS } from "../../mockups";
import { lookOfKind } from "../../shapes";
import { carriedNodes, carryCrop, settle } from "../../state/cropGestures";
import { PICTURE_LOOK, TEXT_LOOK, WASH_LOOK } from "../../textState";
import { setExportScale } from "../artboardCommands";
import { blobKeysOf } from "../blobStore";
import { quadOfNode } from "../boardLayers";
import { layOutColoured } from "../boardLayout";
import {
  lutOf, sameEditState, sameGeometryAs, setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio,
} from "../canvasCommands";
import { shapeChange } from "../carriedCrop";
import { boardOf, featherOf, isTaken, patchBoard, patchFeather, photoOf, removeNode, setBoardChildren, setOcclusion } from "../commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../components";
import { treesOf } from "../copiedTrees";
import { createEditHistory } from "../editHistory";
import { setLook, setWords } from "../fieldCommands";
import { componentOf, detachableOf, detachElement, frameOf, restoreAll, restoreElement, unitOf } from "../frameCommands";
import { deleteNodes, kindOf, orderSiblings, renameNode, setLocked, setShown, stepSiblings } from "../layerCommands";
import { resolveArtboard } from "../layout";
import { attachInMiddle, attachNode, attachedAt, newPicture, newShape, newText, newWash, placeNew, placedAt } from "../newNodes";
import { scaledNodeSizes } from "../nodeSizes";
import { childrenOf, gathered, groupDepthOf, isShownIn, leafIdsOf, leavesOf, leavesOn, placeIn, withChildren } from "../nodeTree";
import { ORIGINAL, isOnOriginal, previewSize, sourceEntry, sourceIdOf, sourceRowsOf, switchSource, takeSource } from "../photoSources";
import { handwritingOf, inkFields, isHandwriting, logoPicture, logoRefOfPicture, pictureRef } from "../pictures";
import { attachToImage, detachFromImage } from "../reparent";
import { elementKeys } from "../resolveInstance";
import { layoutShowing, seenLeaves, seenNode, shownNode } from "../seenNodes";
import { initialSlices, keepSlices, resetSliceRegion, setSliceAspect, setSliceCount, setSliceRegion } from "../slices";
import { startGesture, transformed } from "../transformNodes";
import { EXIF, envOf, logoOfNeed, measure, savedTemplate } from "./todaysFrame";
import { turnedBoard } from "./turnedBoard";

// What the artboard is laid out with, which changes while there is an edit: a font, a logo or
// the photo's EXIF comes late, a logo or a name in the settings is another. `version` with it.
const newEnv = () => ({ ...envOf(EXIF["Canon R5"]), marginLight: ({ x }) => (x < 0.5 ? 0.1 : 0.9), version: 1 });
const TEMPLATES = [
  ...FRAME_TEMPLATES.map((tpl) => componentFromBuiltin(tpl)),
  ...[{}, { aspect: "4:5" }, { bg: { color: "#101010" } }, { photo: { radius: 0.03 } }].map((canvas, i) => componentFromUserTemplate({
    ...savedTemplate(canvas), id: `user:${i}`,
    layers: savedTemplate(canvas).layers.map((layer) => (layer.stickerPath?.startsWith("data:") && !layer.logoRef ? { ...layer, stickerPath: "/s/0.png" } : layer)),
  })),
];
const WITH_CAMERA = TEMPLATES.filter(({ def }) => def.canvas?.mockup);

// What is attached to the photo, and what the user put on the artboard, in groups there too.
const attachedOf = (doc) => leavesOn(doc, "photo");
const ownOf = (doc) => leavesOn(doc, "board").filter(({ place }) => place);
// These nodes with all that is in their groups, each group before what is in it.
const treeOf = (nodes) => nodes.flatMap((node) => (node.type === "group" ? [node, ...treeOf(node.children)] : [node]));
const isGroup = ({ type }) => type === "group";
// What the user put on the artboard, and the groups of it.
const ownTreeOf = (doc) => treeOf(boardOf(doc).children).filter((node) => isGroup(node) || (node.place && node.type !== "instance"));
const groupsOf = (doc) => [...treeOf(photoOf(doc).children), ...treeOf(boardOf(doc).children)].filter(isGroup);

const idsOf = (items) => items.map(({ id }) => id);
const nodeIn = (doc, id) => placeIn(doc, id)?.node;
const isAttachedIn = (doc, id) => placeIn(doc, id)?.side === "photo";
const sameOnes = (a, b) => a.length === b.length && a.every((one, i) => one === b[i]);

const S1 = { w: 6048, h: 4024 };
// Other renditions of it: of its shape, nearly, and not at all.
const RENDITIONS = [S1, { w: 3024, h: 2012 }, { w: 1620, h: 1078 }, { w: 6000, h: 4000 }, { w: 4024, h: 6048 }];
// The shapes of the pictures that are made of it: another ratio, and the photo's own to half a
// percent, which 3:2 is too.
const PICTURES = [3 / 2, 4 / 3, 1, 2 / 3, (S1.w / S1.h) * 1.004];
// The size a document's photo is read at: of a picture made of it only the shape is known.
const readSize = (doc, { s1 }) => (isOnOriginal(doc) ? s1 : { w: sourceEntry(doc).s1Aspect, h: 1 });
const pixels = (what) => `data:image/png;base64,${what}`;

// Numbers from a seed (a linear congruential generator), and choices by them.
function randomFrom(seed) {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// ── What a tool writes of what is on the photo and on the artboard ───────────
//
// A write is a function of the document there is by then and of the current step's, (doc, head)
// → doc, as the history asks a command. What it writes, and of which, is picked before, so that it
// is the same one however often it is asked. `things` are the nodes a tool read, as a panel
// shows them (seenNodes.shownNode), now or a while ago: it goes by the numbers it read, and
// writes them to what has their ids by then.

const MOST = 14; // of them that are shown

// What the panels write of one: how it looks and how large it is, not what nor where it is.
const LOOKS = {
  text: Object.keys(TEXT_LOOK),
  image: [...Object.keys(PICTURE_LOOK).filter((field) => field !== "scale"), "width"],
  shape: Object.keys(WASH_LOOK),
};
const looksOf = (thing) => (isShape(thing) ? Object.keys(lookOfKind(thing.shape, 0)) : LOOKS[thing.type]);
const lookOf = (thing) => structuredClone(Object.fromEntries(looksOf(thing).filter((field) => field in thing).map((field) => [field, thing[field]])));

const isText = ({ type }) => type === "text";
const isPicture = ({ type }) => type === "image";

/**
 * @param {object} sides  operations's; of them the history, and what is said here of a write:
 *   `written`, the ids it writes fields of, `touched`, those it takes away, and `ordered`,
 *   whether it puts something in another place among the others
 * @param {(id, moves, options) => write} moving  a gesture of one, begun on the document there is
 */
function writesFrom({ random, pick }, sides, moving) {
  const { history } = sides;
  const contextOf = (doc) => history.contextOf(doc);
  let count = 0;
  const id = (letter) => {
    count += 1;
    return `${letter}${count}`;
  };
  const all = (writes) => (doc, head) => writes.reduce((now, write) => write(now, head), doc);
  const nothing = (doc) => doc;
  const one = (things, isFor, write) => {
    const chosen = pick(things.filter(isFor));
    return chosen ? write(chosen) : nothing;
  };

  // ── Of one that is there ──
  // A template's element can be another template's by now, of the same name.
  const isStill = (doc, thing, { layout }) => seenNode(doc, thing.id, layout)?.type === thing.type;
  const written = (doc, out, thingId, given, head) => {
    const found = writtenApart(doc, out, thingId, given, { contextOf, head });
    if (found) throw new Error(`${thingId}, written by a panel: ${found}`);
    return out;
  };
  const look = (thing, patch) => {
    sides.written.add(thing.id);
    return (doc, head) => {
      const ctx = contextOf(doc);
      if (!isStill(doc, thing, ctx)) return doc;
      const given = typeof patch === "function" ? patch(shownNode(doc, thing.id, ctx)) : patch;
      return written(doc, setLook(doc, thing.id, patch, { ctx, head }), thing.id, given, head);
    };
  };
  const words = (thing, text) => {
    sides.written.add(thing.id);
    return (doc, head) => {
      const ctx = contextOf(doc);
      if (!isStill(doc, thing, ctx)) return doc;
      return written(doc, setWords(doc, thing.id, text, { ctx, head }), thing.id, { text }, head);
    };
  };
  const behind = (thing, z) => {
    sides.written.add(thing.id);
    return (doc) => (isAttachedIn(doc, thing.id) ? setOcclusion(doc, thing.id, z) : doc);
  };
  const without = (ids) => {
    for (const each of ids) sides.touched.add(each);
    return (doc) => deleteNodes(doc, ids);
  };
  const move = (thing) => {
    sides.written.add(thing.id);
    return moving(thing.id, { dx: 0.0037, dy: -0.0011 }, { judges: "panel" });
  };
  // Another picture in its place: another file or other pixels, and of another shape; a logo in
  // another colour; handwriting in another ink.
  const picture = (thing) => {
    const [n, color, natural] = [Math.floor(random() * 5), pick(["#141414", "#ffffff"]), pick([{ w: 900, h: 600 }, { w: 600, h: 600 }])];
    const { blobs } = history;
    const logo = logoRefOfPicture(thing);
    if (logo) return look(thing, () => ({ ...logoPicture({ ...logo, color }), pixels: pictureRef(pixels(`l${n}`), blobs) }));
    if (isHandwriting(thing)) {
      const handwriting = { ...handwritingOf(thing), fill: { mode: "solid", color } };
      return look(thing, () => inkFields({ dataUrl: pixels(`i${n}`), natural: thing.natural, handwriting }, blobs));
    }
    return look(thing, () => ({ source: pictureRef(pixels(`c${n}`), blobs), natural }));
  };

  // ── New ones ──
  // `made`: () => the node, which its pixels go into the history's store with.
  // Its middle is where it was put, but of what the photo's data make another than it was put
  // there as.
  const putAt = (doc, node, x, y) => {
    const { cx, cy } = mayMove(node) ? roundOf(quadOf(doc, node.id, contextOf(doc))) : { cx: x, cy: y };
    if (Math.hypot(cx - x, cy - y) > 1e-6) throw new Error(`${node.id} is at ${[cx, cy]}, not where it was put, ${[x, y]}`);
    return doc;
  };
  const onPhoto = (made) => {
    const at = random() < 0.8 ? { x: random(), y: random() } : null;
    return (doc) => {
      const ctx = contextOf(doc);
      const node = made();
      if (at) return attachNode(doc, attachedAt(node, at, ctx.frames));
      const { x, y, w, h } = ctx.layout.photo.box;
      return putAt(attachInMiddle(doc, node, ctx), node, x + w / 2, y + h / 2);
    };
  };
  const onBoard = (made) => {
    const [x, y] = [random(), random()];
    return (doc) => {
      const { frames: { s2, s3 }, layout: { size }, measure: widthOf, pictureSize } = contextOf(doc);
      const node = made();
      // As large as it would be on the photo.
      const k = s2.w / Math.min(s3.w, s3.h);
      const options = { width: node.scale * k, measure: widthOf, pictureSize };
      const out = placeNew(doc, placedAt({ ...node, ...scaledNodeSizes(node, k) }, { x: x * size.w, y: y * size.h }, size, options));
      if (isText(node) && !nodeIn(out, node.id).autoColor) throw new Error(`${node.id}, new on the artboard, goes by no ground`);
      return putAt(out, node, x * size.w, y * size.h);
    };
  };
  const either = (made) => (random() < 0.2 ? onBoard : onPhoto)(made);
  const text = (more) => {
    const own = { text: "t", fontSize: Math.round(20 + random() * 200), ...(random() < 0.3 ? { glow: true, glowBlur: 31 } : null), ...more };
    const as = { id: id("t") };
    return () => newText(own, as);
  };
  const boundText = () => onBoard(text({ bind: { content: "{camera_model}" } }));
  const sticker = () => {
    const as = { id: id("s") };
    const src = random() < 0.5 ? pixels(count % 7) : `/l/${count}.png`;
    const scale = 0.05 + random() * 0.3;
    return () => newPicture({ source: pictureRef(src, history.blobs), natural: { w: 900, h: 600 }, name: "cat" }, { scale }, as);
  };
  const handwriting = () => {
    const as = { id: id("h") };
    const ink = { dataUrl: pixels(`i${count % 5}`), natural: { w: 700, h: 300 }, handwriting: { text: "Hi", rawPath: `/h/${count}.png`, fill: { mode: "solid", color: "#ffffff" } } };
    const scale = 0.1 + random() * 0.3;
    return () => newPicture({ ...inkFields(ink, history.blobs), name: "Hi" }, { scale }, as);
  };
  const cameraLogo = () => {
    const as = { id: id("c") };
    const ref = { variant: "wordmark", kind: null, strict: false, color: pick(["#141414", "#ffffff"]), ...pick([null, { scope: "brand" }]) };
    const natural = { w: pick([480, 1912]), h: 400 };
    const own = { scale: 0.03 + random() * 0.1, rotation: pick([0, 0, 90]) };
    return onBoard(() => newPicture({ ...logoPicture(ref), pixels: pictureRef(pixels("canon"), history.blobs), natural, name: "Canon" }, own, as));
  };
  const shape = () => {
    const as = { id: id("r"), width: 40 + random() * 600 };
    const own = { shape: pick(["rect", "ellipse", "triangle", "polygon", "star", "line", "arrow"]), rotation: pick([0, 0, 30]) };
    return () => newShape(own, as);
  };
  const wash = () => {
    const as = { id: id("o"), name: "w" };
    return (doc) => attachNode(doc, newWash({ edge: "left", coverage: 0.4 }, as));
  };
  const newOne = () => pick([() => either(text()), () => either(sticker()), () => either(sticker()), () => either(handwriting()), () => either(shape()), wash, boundText, cameraLogo])();
  // No more of them than MOST: others go, wherever they are, from one of all that are shown on.
  const capped = () => {
    const from = random();
    return (doc) => {
      const ids = idsOf(seenLeaves(doc, history.layoutOf(doc)));
      if (ids.length <= MOST) return doc;
      const first = Math.floor(from * ids.length);
      const gone = [...ids.slice(first), ...ids.slice(0, first)].slice(0, ids.length - MOST);
      for (const each of gone) sides.touched.add(each);
      return deleteNodes(doc, gone);
    };
  };
  // What is new on either side, under all the others there.
  const underneath = (write) => (doc, head) => {
    const out = write(doc, head);
    return [photoOf(out).id, boardOf(out).id].reduce((now, parentId) => {
      const order = idsOf(childrenOf(now, parentId)).filter((each) => each !== photoOf(now).id);
      const made = order.filter((each) => !isTaken(doc, each));
      return made.length ? orderSiblings(now, parentId, [...made, ...order.filter((each) => !made.includes(each))]) : now;
    }, out);
  };

  const edits = {
    same: (things) => all(things.map((thing) => look(thing, lookOf(thing)))),
    copied: (things) => all(things.map((thing) => look(thing, () => lookOf(thing)))),
    copiedAndMoved: (things) => all([edits.copied(things), edits.moved(things)]),
    moved: (things) => one(things, (thing) => !isWash(thing), move),
    sized: (things) => one(things, () => true, (thing) => {
      if (isText(thing)) return look(thing, { fontSize: thing.fontSize + 1 });
      if (isShape(thing)) return look(thing, pick([{ width: thing.width * 1.01 }, { strokeWidth: thing.strokeWidth + 1 }]));
      return look(thing, isPicture(thing) ? { width: thing.width * 1.01 } : { opacity: (thing.opacity + 1) % 100 });
    }),
    typed: (things) => one(things, isText, (thing) => words(thing, `${thing.text}a`)),
    coloured: (things) => one(things, isText, (thing) => look(thing, { fillColor: pick(["#ff0000", "#1a1a1a"]) })),
    emptied: (things) => one(things, isText, (thing) => words(thing, "")),
    recoloured: (things) => one(things, isPicture, picture),
    putBehind: (things) => one(things, (thing) => !isWash(thing) && thing.side === "photo" && !thing.element, (thing) => behind(thing, pick([0, 0.3, 1]))),
    // In the panel, or by its corner on the stage.
    rotated: (things) => one(things, (thing) => !isWash(thing), (thing) => {
      const angle = pick([0, 12.5, 90]);
      if (random() < 0.5) return look(thing, { rotation: angle });
      sides.written.add(thing.id);
      return moving(thing.id, { turn: angle }, { judges: false });
    }),
    // Dragged in the layers panel, among those it is with.
    reordered: (things) => one(things, ({ element }) => !element, (thing) => {
      const to = random();
      sides.ordered = true;
      return (doc) => {
        const { parent } = placeIn(doc, thing.id) ?? {};
        if (!parent) return doc;
        const order = idsOf(childrenOf(doc, parent.id)).filter((each) => each !== photoOf(doc).id && each !== thing.id);
        const at = Math.floor(to * (order.length + 1));
        return orderSiblings(doc, parent.id, [...order.slice(0, at), thing.id, ...order.slice(at)]);
      };
    }),
    // One, or some at once.
    added: () => all([...Array.from({ length: 1 + Math.floor(random() * 3) }, newOne), capped()]),
    inserted: () => all([underneath(newOne()), capped()]),
    deleted: (things) => one(things, () => true, (thing) => without([thing.id])),
    cleared: (things) => (random() < 0.35 ? without(idsOf(things)) : nothing),
    framed: (things) => all([without(idsOf(things.filter(({ side, element }) => side === "board" || element))), boundText(), boundText()]),
    // Taken to the side it is on already: that is nothing.
    halfFramed: (things) => one(things, ({ element }) => !element, ({ id: chosen }) => (doc) => {
      const across = isAttachedIn(doc, chosen) ? attachToImage : detachFromImage;
      if (across(doc, [chosen], contextOf(doc)) !== doc) throw new Error(`${chosen}, taken to where it is, is a change`);
      return doc;
    }),
  };
  const often = [...Object.keys(edits), ...Array(8).fill("added"), ...Array(4).fill("inserted")];
  return {
    edits,
    /** @returns {{ name, write }} */
    any(things) {
      const name = pick(often);
      return { name, write: edits[name](things) };
    },
    /** What a photo that is opened gets first. */
    first: () => all([onPhoto(text()), wash(), boundText(), onPhoto(sticker()), onPhoto(text())]),
    capped, words, look, behind, without, newId: id,
  };
}

// ── What a tool writes of the photo and the artboard ─────────────────────────

const RATIOS = [
  // One that turns into another preset, one that is no preset on its side, one that is none.
  ...["free", "1:1", "4:5", "2.35:1"].map((aspect) => ({ aspect, customAspect: null })),
  { aspect: "custom", customAspect: { w: 1, h: 2.35 } },
];
const FILLS = [
  null, { kind: "solid", color: "#fff" }, { kind: "derived", mode: "blur", blur: 30 }, { kind: "derived", mode: "palette", color: "#123456" },
  { kind: "gradient", gradient: { from: "#000", to: "#fff", angle: 45 } },
];
const LUTS = [null, { id: "a", name: "A", strength: 0.5 }, { id: "a", name: "A", strength: 1 }, { id: "b", name: "B", strength: 0 }];

function canvasFrom({ random, pick }) {
  const turnsOf = (geometry, patch) => {
    const turns = d4ToLegacy(geometry.orient);
    return d4FromLegacy({ ...turns, ...patch(turns) });
  };
  const ratioOf = (aspect = pick([null, "4:5", "9:16"])) => {
    const style = pick([null, { radius: 3, shadow: 4 }]);
    return (doc, head) => setPhotoStyle(setRatio(doc, aspect, head), style, head);
  };
  const of = (set, values) => () => {
    const value = pick(values);
    return (doc, head) => set(doc, value && structuredClone(value), head);
  };
  const margins = () => {
    const pad = { top: random(), right: 0.1, bottom: 0.1, left: 0.1 };
    return (doc, head) => setMargins(doc, pad, head);
  };
  const lut = of(setLut, LUTS);
  return {
    margins, ratioOf, lut,
    any: () => pick([margins, ratioOf, of(setFill, FILLS), of(setBackground, FILLS), lut])(),
    geometry: {
      turned: (geometry) => {
        const { cx, cy, w, h } = geometry.crop;
        return { ...geometry, orient: turnsOf(geometry, ({ quarterTurns }) => ({ quarterTurns: (quarterTurns + 1) % 4 })), angle: 0, crop: { cx: 1 - cy, cy: cx, w: h, h: w } };
      },
      straightened: (geometry) => ({ ...geometry, angle: pick([3, 7, -12.5]), crop: { ...geometry.crop, w: geometry.crop.w * 0.9, h: geometry.crop.h * 0.9 } }),
      flippedX: (geometry) => ({ ...geometry, orient: turnsOf(geometry, ({ flipX }) => ({ flipX: !flipX })) }),
      flippedY: (geometry) => ({ ...geometry, orient: turnsOf(geometry, ({ flipY }) => ({ flipY: !flipY })) }),
      // Mirrored both ways and upside down: as it was.
      sameOnScreen: (geometry) => ({ ...geometry, orient: turnsOf(geometry, ({ quarterTurns, flipX, flipY }) => ({ quarterTurns: (quarterTurns + 2) % 4, flipX: !flipX, flipY: !flipY })) }),
      cropped: (geometry) => ({ ...geometry, ...pick(RATIOS), crop: { cx: 0.5, cy: 0.5, w: 0.2 + random() * 0.3, h: 0.2 + random() * 0.3 } }),
    },
    // What there is, said otherwise: a LUT's name and its file, a ratio in numbers or in words, a
    // field that says what none does.
    inOtherWords(doc, head) {
      const { size: { pad, aspect }, fill } = boardOf(doc);
      const { style, adjustments } = photoOf(doc);
      const graded = lutOf(adjustments);
      const [w, h] = (aspectWords(aspect) ?? "").split(":").map(Number);
      const ratio = typeof aspect === "string" ? { w, h } : aspectWords(aspect) ?? undefined;
      let out = setLut(doc, graded && { ...graded, name: `${graded.name}2`, hash: "another" }, head);
      out = setMargins(out, { ...pad }, head);
      out = setRatio(out, ratio, head);
      out = setFill(out, fill && { ...fill, gradient: fill.gradient ?? null, ...(fill.kind === "derived" ? { from: "another" } : null) }, head);
      return setPhotoStyle(out, style && { ...style, name: "soft", innerBorderWidth: style.innerBorderWidth ?? 0 }, head);
    },
  };
}

// ── Where a thing is drawn, roughly (docs/edit-document.md, 13.3 item 8) ─────
//
// A circle about the corners of what is drawn of it on the artboard, in R, has all of it: clear
// of a box, none of it is in the box; its middle in a box, some of it is. And all of its corners
// in a box, all of it is.

// The corners of one there is, by the layout: of what is attached to the photo it has none.
function quadOf(doc, id, ctx) {
  const node = placeIn(doc, id)?.node;
  return node?.anchor ? quadOfNode(node, ctx) : ctx.layout.boxes[id].quad;
}
// Its middle, and how far its farthest corner is from that.
function roundOf(quad) {
  const [cx, cy] = [0, 1].map((k) => quad.reduce((sum, corner) => sum + corner[k], 0) / 4);
  return { cx, cy, r: Math.max(...quad.map(([x, y]) => Math.hypot(x - cx, y - cy))) };
}
const isClearOf = ({ cx, cy, r }, box) => Math.hypot(Math.max(box.x - cx, 0, cx - box.x - box.w), Math.max(box.y - cy, 0, cy - box.y - box.h)) > r + 1e-6;
const isMiddleIn = ({ cx, cy }, box) => Math.min(cx - box.x, box.x + box.w - cx, cy - box.y, box.y + box.h - cy) > 1e-6;
const isMiddleOff = ({ cx, cy }, box) => isClearOf({ cx, cy, r: 0 }, box);
// How far all of its corners are in a box, less than none where one is out of it.
const roomIn = (quad, box) => Math.min(...quad.flatMap(([x, y]) => [x - box.x, box.x + box.w - x, y - box.y, box.y + box.h - y]));
const artboardOf = ({ size }) => ({ x: 0, y: 0, ...size });

// ── What is done ─────────────────────────────────────────────────────────────

/**
 * @param {object} sides
 *   history: createEditHistory()
 *   view: { zoom }, the crop tool's
 *   photo: { s1 }, which the photo is at the time
 *   clip: { items, trees, keys }, what was copied last: of each thing its side and how it looked,
 *     how they are grouped, and the blobs of those on the photo, which the history keeps for as
 *     long as that is the photo there is
 *   files: Map, the name of each picture there ever was → its file
 *   touched, written, ordered, crossed, groups: what the last operation names, for what holds of
 *     the rest (runEdit)
 * @param {(before, going) => void} expectMoves  after a write: what it took between the photo
 *   and the artboard, and where what it moved is. `going`: the gesture it went by, or null
 * @returns { usual, unusual, rare }, and what only some edits have (runEdit's options):
 *   `ofGroups`, what makes groups, and `ofPictures`, what the photo is drawn from
 */
function operations(chance, sides, expectMoves) {
  const { history, view, photo, clip, env, moved } = sides;
  const { random, pick } = chance;
  const zoomTo = (zoom) => {
    view.zoom = zoom;
  };
  const docNow = () => history.live.doc;
  // And which fonts, logos and data of the photo it is of.
  const contextOf = (doc) => ({ ...history.contextOf(doc), version: env.version });
  const contextNow = () => contextOf(docNow());
  const geometryNow = () => photoOf(docNow()).geometry;

  // What there is to see, but the photo: attached to it, on the artboard, and a template's
  // elements, as a panel shows each. And what of it can be moved.
  const seen = () => seenLeaves(docNow(), history.layoutOf(docNow()));
  const things = () => {
    const ctx = contextNow();
    return seenLeaves(docNow(), ctx.layout).map(({ id }) => shownNode(docNow(), id, ctx));
  };
  const isAttached = (id) => isAttachedIn(docNow(), id);
  const movable = () => things().filter((thing) => !isWash(thing));
  // What may go off the photo and back: no wash, no words bound to the photo's data, no logo,
  // nor what is in a group, nor a template's.
  const mayGo = (thing) => !isWash(thing) && !thing.bind && !logoRefOfPicture(thing) && !thing.element && !placeIn(docNow(), thing.id)?.groups.length;

  // ── The history's ways to write ──
  // The gesture that what is written goes by, if it goes by one.
  let going = null;
  const byGesture = (gesture, moves, options) => (doc) => {
    going = { gesture, moves, options };
    return transformed(doc, gesture, moves, options);
  };
  // One begun on the document there is by then, as an arrow key and the align bar begin one.
  const moving = (id, move, options) => (doc) => byGesture(startGesture(doc, [id], contextOf(doc)), { [id]: move }, options)(doc);
  // What goes to the other side goes as a drag took it, as the stage and the align bar say.
  const writing = (how) => {
    const before = docNow();
    going = null;
    how();
    history.crossings.note(before, docNow(), { dragged: true });
    expectMoves(before, going);
  };
  // `ifChanged`: as some of the panels write.
  const commit = () => history.commitCurrent();
  const step = (write) => {
    const ifChanged = random() < 0.5;
    writing(() => history.command((doc, { head }) => write(doc, head), { ifChanged }));
  };
  const live = (write) => writing(() => history.applyDoc((doc, { head }) => write(doc, head), { ifChanged: false }));
  const run = (signature, write) => {
    const ifChanged = random() < 0.5;
    writing(() => history.commandCoalesced(signature, write, { ifChanged }));
  };
  const nudged = (id, by) => writing(() => history.nudge([id], (doc) => moving(id, { dx: by * 0.01 }, { judges: "drag" })(doc)));
  const apply = (write, options) => history.apply((doc, { head }) => write(doc, head), options);
  const record = (write, options) => history.record((doc, { head }) => write(doc, head), options);
  const cropped = (geometry, options) => (doc, head) => setCrop(doc, geometry, { head, ...options });

  const writes = writesFrom(chance, sides, moving);
  const { edits } = writes;
  const canvas = canvasFrom(chance);
  const { geometry } = canvas;
  // What a closure from a while ago would still write.
  let stale = null;
  const remembered = () => ({ doc: docNow(), ctx: { ...contextNow(), env: { ...env } }, things: things() });
  // What of it is there by now, mostly; and what is gone since, at times. A tool that has nothing
  // of it any more reads what there is.
  const isThere = (thing) => seen().some(({ id }) => id === thing.id);
  const staleThings = () => {
    if (!stale.things.some(isThere) && random() < 0.7) stale = remembered();
    return random() < 0.7 ? stale.things.filter(isThere) : stale.things;
  };
  // A gesture of one of them, begun then, goes on.
  const staleMove = (options) => {
    const chosen = pick(staleThings().filter((thing) => !isWash(thing)));
    if (!chosen) return (doc) => doc;
    sides.written.add(chosen.id);
    return byGesture(startGesture(stale.doc, [chosen.id], stale.ctx), { [chosen.id]: { dx: 0.0037 * (1 + random()), dy: -0.0011 } }, options);
  };

  const soften = (feather = pick([DEFAULT_FEATHER, DEFAULT_FEATHER, 0, 0.2, 0.3])) => history.setFeather(feather);
  // The crop and what is attached carried over to another rendition (useCarriedCrop), of every
  // step and of the baseline.
  const carryTo = (s1 = pick(RENDITIONS)) => {
    const [from, to] = [photo.s1, s1].map(({ w, h }) => ({ width: w / 4, height: h / 4 }));
    const first = random() < 0.5;
    const mapGeometry = (own) => carryCrop(own, from, to, first);
    const carried = mapGeometry(geometryNow());
    const were = [history.live, ...history.steps];
    history.mapHistory({ mapGeometry, mapNode: carriedNodes(from, to, first), by: shapeChange(from, to, first) ?? [1, 1] });
    apply(cropped(carried, { carried: true }), { carried: true });
    [history.live, ...history.steps].forEach(({ doc }, i) => {
      if (!isOnOriginal(were[i].doc) && doc !== were[i].doc) throw new Error("another rendition of the photo is another edit on a picture made of it");
    });
  };
  // The geometries there were on the photo itself as that got a rendition of another shape.
  const rerendered = new WeakSet();
  const showRendition = (s1) => {
    const isOfItsShape = s1.w * photo.s1.h === s1.h * photo.s1.w;
    photo.s1 = s1;
    sides.files.set(ORIGINAL, `/p${s1.w}.jpg`);
    const were = [history.live, ...history.steps];
    history.setPhoto({ s1, source: { path: `/p${s1.w}.jpg` } });
    [history.live, ...history.steps].forEach(({ doc }, i) => {
      if (!isOnOriginal(were[i].doc) && photoOf(doc) !== photoOf(were[i].doc)) throw new Error("another rendition of the photo is another edit on a picture made of it");
      if (isOnOriginal(doc) && !isOfItsShape) rerendered.add(photoOf(doc).geometry);
    });
  };
  // The photo's EXIF is that of every picture made of it, and there before one is.
  const knowExif = (exif) => Object.assign(env, { exif: Object.fromEntries([...sides.files.keys()].map((sid) => [sid, exif])), version: env.version + 1 });

  // ── Between the photo and a margin (docs/edit-document.md, 13.3 item 8) ──
  // The widest margin, or null where there is none: its middle, and the middle of its far
  // edge, the artboard's, a hair inside it (a thing there is half past the artboard's edge).
  const marginOf = ({ pad, size, photo: { box } }) => {
    const side = ["top", "right", "bottom", "left"].reduce((most, one) => (pad[one] > pad[most] ? one : most), "top");
    if (!(pad[side] > 0)) return null;
    const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
    const hair = pad[side] * 1e-3;
    return {
      top: { middle: [mx, box.y - pad.top / 2], edge: [mx, hair] },
      bottom: { middle: [mx, box.y + box.h + pad.bottom / 2], edge: [mx, size.h - hair] },
      left: { middle: [box.x - pad.left / 2, my], edge: [hair, my] },
      right: { middle: [box.x + box.w + pad.right / 2, my], edge: [size.w - hair, my] },
    }[side];
  };
  // Where a middle puts a thing as large as a circle of `r` all past the artboard's edge,
  // on any side of it: in no margin.
  const pastPoint = ({ size }, r) => {
    const out = r * (1.1 + random()) + 0.01;
    const [x, y] = [random() * size.w, random() * size.h];
    return pick([[x, -out], [x, size.h + out], [-out, y], [size.w + out, y]]);
  };
  /**
   * A drag on the stage (state/useLayerGestures.js), begun on what there is: every move of it is
   * worked out from there.
   * @returns {{ layout, wasOn, by, to, back, past, quad, isMoved }}
   *   layout: as it began; wasOn: how far all of it was on the photo then
   *   by(dx, dy): it is that far from where it began, in fractions of the artboard, live
   *   to([x, y], moves): its middle goes there, in R, in so many moves
   *   back(): where it began; past(): where it is all past the artboard's edge; quad(): its corners
   *   isMoved(): whether it is anywhere else than where it began, but for the last digits
   */
  const dragOf = (id) => {
    history.flushLayerCommit();
    const [doc, ctx] = [docNow(), contextNow()];
    const { layout } = ctx;
    const gesture = startGesture(doc, [id], ctx);
    const corners = quadOf(doc, id, ctx);
    const from = roundOf(corners);
    sides.written.add(id);
    let at = [0, 0];
    const by = (dx, dy) => {
      at = [dx, dy];
      live(byGesture(gesture, { [id]: { dx, dy } }, { judges: "drag" }));
    };
    return {
      layout, by, wasOn: roomIn(corners, layout.photo.box),
      to([x, y], moves = 3) {
        const [x0, y0] = at;
        const [x1, y1] = [(x - from.cx) / layout.size.w, (y - from.cy) / layout.size.h];
        for (let i = 1; i <= moves; i += 1) by(x0 + ((x1 - x0) * i) / moves, y0 + ((y1 - y0) * i) / moves);
      },
      back: () => by(0, 0),
      past: () => pastPoint(layout, from.r),
      quad: () => corners.map(([x, y]) => [x + at[0] * layout.size.w, y + at[1] * layout.size.h]),
      isMoved: () => at.some((way) => Math.abs(way) > 1e-9),
    };
  };
  // Of a drag of the first of them that can be moved, or of none.
  const NO_DRAG = { by() {}, back() {} };
  const firstDrag = () => {
    const [first] = movable();
    return first ? dragOf(first.id) : NO_DRAG;
  };

  // ── The layers panel's, by its rows (doc/layerCommands.js) ──
  // Every row: the artboard, what is on it, what is attached to the photo, in groups there
  // too, a template's elements (not those deleted), hidden ones too.
  const rowIds = () => {
    const doc = docNow();
    const frame = frameOf(doc);
    const elements = frame ? idsOf(history.layoutOf(doc).resolved[frame.id] ?? []) : [];
    return [boardOf(doc).id, ...idsOf(treeOf(boardOf(doc).children)), ...idsOf(treeOf(photoOf(doc).children)), ...elements];
  };
  const someOf = (ids) => {
    const chosen = ids.filter(() => random() < 0.25);
    return chosen.length || !ids.length ? chosen : [pick(ids)];
  };
  const shuffled = (ids) => {
    const out = [...ids];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const overrideOf = (frame, key) => (Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : undefined);
  // A field a row says yes or no of: its node's, or its element's override's.
  const flagged = (command, field) => () => {
    const ids = someOf(rowIds());
    const value = random() < 0.5;
    sides.touched = new Set(ids);
    history.command((doc) => command(doc, ids, value));
    const doc = docNow();
    const frame = frameOf(doc);
    for (const id of ids) {
      const kind = kindOf(doc, id);
      const is = ["attached", "placed", "instance", "group"].includes(kind) ? nodeIn(doc, id)[field]
        : kind === "element" && !ids.includes(frame.id) ? overrideOf(frame, id.slice("frame/".length))?.[field] ?? (field === "visible") : value;
      if (is !== value) throw new Error(`${id} is ${field} ${is}, not ${value}`);
    }
  };

  // ── Copied and pasted ──
  // The groups a paste makes, and those this does.
  let count = 0;
  const newGroupId = () => {
    count += 1;
    sides.groups.add(`group-${count}`);
    return `group-${count}`;
  };
  // What is to be copied of these, by what each is: all of the photo's and of the user's own but
  // a camera's logo with no picture, and of the template's what is shown.
  const copy = (ids) => {
    const doc = docNow();
    const { logos } = history.layoutOf(doc);
    const shown = new Set(idsOf(seen()));
    const isCopied = (id) => {
      const kind = kindOf(doc, id);
      return kind === "attached" || (kind === "element" && shown.has(id)) || (kind === "placed" && logos[id] !== null);
    };
    const chosen = leafIdsOf(doc, ids);
    const expected = drawnIn(doc, history.layoutOf(doc)).filter((id) => chosen.includes(id) && isCopied(id));
    if (history.canCopy(ids) !== expected.length > 0) throw new Error(`${ids} can ${expected.length ? "not " : ""}be copied`);
    history.copyNodes(ids);
    if (!expected.length) return;
    const ctx = contextNow();
    clip.items = expected.map((id) => {
      const thing = shownNode(doc, id, ctx);
      return { id, thing, side: thing.side === "photo" && !thing.element ? "photo" : isWash(thing) ? "photo" : "board" };
    });
    // How they are grouped, by what each is of the copies.
    clip.trees = treesOf(doc, ids, clip.items.map(({ thing }) => ({ node: thing })));
    clip.keys = blobKeysOf(attachedOf(doc).filter(({ id }) => expected.includes(id)));
  };
  const nodeTree = (node) => (isGroup(node)
    ? { name: node.name, opacity: node.opacity, visible: node.visible, locked: node.locked, children: node.children.map(nodeTree) }
    : { visible: node.visible, locked: node.locked });
  // Pasted, there is one more of each, that looks as it did, over what is on the side it was on;
  // grouped as they were. `isJustCopied`: nothing was done since: they are all as large, and all
  // as far from what they are copies of.
  const paste = ({ isJustCopied = false } = {}) => {
    const were = docNow();
    const top = history.paste({ idOf: () => writes.newId("p"), groupIdOf: newGroupId });
    const doc = docNow();
    const made = Object.fromEntries(["photo", "board"].map((side) => [side, leavesOn(doc, side).filter(({ id }) => !isTaken(were, id))]));
    const ctx = contextNow();
    const pairs = ["photo", "board"].flatMap((side) => {
      const items = clip.items.filter((item) => item.side === side);
      if (items.length !== made[side].length) throw new Error(`${idsOf(items)} pasted on the ${side} are ${idsOf(made[side])}`);
      return made[side].map((node, i) => ({ now: shownNode(doc, node.id, ctx), item: items[i] }));
    });
    // Of a camera's logo there can be none to see, once the photo is said to be another camera's.
    for (const { now, item } of pairs) {
      if (!now && !isJustCopied && logoRefOfPicture(item.thing)) continue;
      const found = lookApart(now, item.thing, { isJustCopied });
      if (found) throw new Error(`${now.id}, a copy of ${item.id}, looks otherwise: ${found}`);
    }
    const asTree = (tree) => (tree.group ? { ...tree.group, children: tree.children.map(asTree) } : { visible: tree.visible, locked: tree.locked });
    const regrouped = difference(top.map((id) => nodeTree(nodeIn(doc, id))), (clip.trees ?? []).map((tree) => ({ ...asTree(tree), visible: true, locked: false })));
    if (regrouped) throw new Error(`pasted, it is grouped in another way: ${regrouped}`);
    const pasted = new Set([...made.photo, ...made.board].map(({ id }) => id));
    for (const { id } of [...attachedOf(doc), ...ownOf(doc)]) if (!pasted.has(id) && !valueEquals(placeIn(doc, id).groups, placeIn(were, id).groups)) throw new Error(`${id} is in another group`);
    if (isJustCopied) expectBeside(pairs, were, doc);
    moved.pasted += (clip.trees ?? []).filter(({ group }) => group).length;
    moved.copies += pasted.size;
  };
  // Side by side with what they are copies of, all of them by the same distance.
  const expectBeside = (pairs, were, doc) => {
    const [before, after] = [were, doc].map((each) => history.contextOf(each));
    let distance = null;
    for (const { now, item: { id, thing } } of pairs) {
      const far = farApart(sizesOf(now), sizesOf(thing));
      if (far) throw new Error(`${now.id}, a copy of ${id}, is as large as another: ${far}`);
      if (isWash(thing)) continue;
      const [from, to] = [roundOf(quadOf(were, id, before)), roundOf(quadOf(doc, now.id, after))];
      const own = [to.cx - from.cx, to.cy - from.cy];
      distance ??= own;
      if (own.some((by, k) => Math.abs(by - distance[k]) > 1e-6)) throw new Error(`${now.id} is ${own} from ${id}, the others ${distance}`);
    }
  };

  const usual = {
    layers() {
      const { name, write } = writes.any(things());
      sides.edit = name;
      step(write);
    },
    // Off the photo: all of it in the widest margin, or half past that margin's far edge, or
    // its middle on the photo's edge, or all of it past the artboard's edge.
    dragOut() {
      commit();
      const chosen = pick(movable().filter(({ id }) => isAttached(id)));
      if (!chosen) return;
      const goes = mayGo(chosen);
      const drag = dragOf(chosen.id);
      const { box } = drag.layout.photo;
      const margin = marginOf(drag.layout);
      const roll = random();
      const where = margin && roll < 0.45 ? "middle" : margin && roll < 0.65 ? "edge" : roll < 0.8 ? "past" : "photo";
      drag.to({
        middle: () => margin.middle,
        edge: () => margin.edge,
        past: () => drag.past(),
        photo: () => [box.x + random() * box.w, box.y + box.h],
      }[where]());
      commit();
      // Half on the photo, all past the artboard's edge, what never goes, or what is where it was
      // (off the photo already, by a crop) is the photo's; all off the photo and some of it in a
      // margin is not.
      const round = roundOf(drag.quad());
      const isPast = where === "past" && isClearOf(round, artboardOf(drag.layout));
      const stays = !goes || !drag.isMoved() || where === "photo" || isPast;
      const isGone = !stays && where !== "past" && isClearOf(round, box);
      if ((stays || isGone) && isAttached(chosen.id) !== stays) {
        throw new Error(`${chosen.id} dragged ${{ middle: "into a margin", edge: "onto a margin's far edge", past: "past the artboard's edge", photo: "onto the photo's edge" }[where]} is ${stays ? "not" : "still"} the photo's`);
      }
      if (isGone) moved.dragged += 1;
      if (isGone && where === "edge") moved.edges += 1;
      if (isPast && goes && drag.isMoved()) moved.beyond += 1;
    },
    // Onto the middle of the photo: the photo's from then on, if it is all on it there and was
    // not all on it before; and if a drag took it off the photo, wherever it was but there.
    dragIn() {
      commit();
      const chosen = pick(movable().filter(({ id }) => !isAttached(id)));
      if (!chosen) return;
      const goes = mayGo(chosen);
      const drag = dragOf(chosen.id);
      const { box } = drag.layout.photo;
      drag.to([box.x + box.w / 2, box.y + box.h / 2]);
      commit();
      const room = roomIn(drag.quad(), box);
      // Whether a corner is in or out is no matter of the last digit.
      if (goes && [room, drag.wasOn].some((by) => Math.abs(by) < 1e-6)) return;
      const comes = goes && drag.isMoved() && room > 0 && (drag.wasOn < 0 || moved.fromPhoto.has(chosen.id));
      if (isAttached(chosen.id) !== comes) throw new Error(`${chosen.id} dragged onto the photo is ${comes ? "not " : ""}the photo's`);
      if (comes) moved.dragged += 1;
      if (comes && !moved.fromPhoto.has(chosen.id)) moved.new += 1;
    },
    // Into a margin and back where it was, in one drag, by way of past the artboard's edge or
    // not: what it was, among the others as it was. Past the edge it is the photo's on the way.
    outAndBack() {
      commit();
      const margin = marginOf(history.layoutOf(docNow()));
      const chosen = margin && pick(movable().filter((thing) => isAttached(thing.id) && mayGo(thing)));
      if (!chosen) return;
      const { children } = photoOf(docNow());
      const drag = dragOf(chosen.id);
      drag.to(margin.middle, 2);
      if (!isAttached(chosen.id)) moved.away += 1;
      if (random() < 0.5) {
        drag.to(drag.past(), 1);
        if (!isAttached(chosen.id)) throw new Error(`${chosen.id} dragged on past the artboard's edge is not the photo's`);
        moved.beyond += 1;
      }
      drag.back();
      commit();
      const found = difference(photoOf(docNow()).children, children);
      if (found) throw new Error(`${chosen.id} there and back is not what it was, where it was: ${found}`);
    },
    // Into a margin, maybe past the artboard's edge in a drag of its own, where it is the
    // artboard's still, and back in a drag of its own: the photo's again, as deep as it was.
    outThenIn() {
      commit();
      const margin = marginOf(history.layoutOf(docNow()));
      const chosen = margin && pick(movable().filter((thing) => isAttached(thing.id) && mayGo(thing)));
      if (!chosen) return;
      const deep = pick([0.3, 0.6, 1]);
      step(writes.behind(chosen, deep));
      const { cx, cy } = roundOf(quadOf(docNow(), chosen.id, contextNow()));
      dragOf(chosen.id).to(margin.middle);
      commit();
      if (isAttached(chosen.id)) return;
      if (random() < 0.5) {
        const drag = dragOf(chosen.id);
        drag.to(drag.past());
        commit();
        if (isAttached(chosen.id)) throw new Error(`${chosen.id} of the artboard's, dragged past its edge, is the photo's`);
        moved.beyond += 1;
      }
      const back = dragOf(chosen.id);
      back.to([cx, cy]);
      commit();
      if (roomIn(back.quad(), back.layout.photo.box) < 1e-6) return;
      moved.depths += 1;
      const node = attachedOf(docNow()).find(({ id }) => id === chosen.id);
      if ((node?.occlusion?.z ?? (node ? 1 : null)) !== deep) throw new Error(`${chosen.id} back on the photo is ${node ? `${node.occlusion?.z ?? 1} deep` : "not on it"}, not ${deep}`);
    },
    coalesced() {
      const name = pick(["sized", "moved", "copiedAndMoved", "typed", "putBehind", "recoloured", "same"]);
      const write = edits[name](things());
      sides.edit = name;
      run(pick(["a", "b"]), write);
    },
    softened: () => soften(),
    template() {
      // Not many have a camera: those more often than by themselves.
      const component = pick(random() < 0.4 ? WITH_CAMERA : TEMPLATES);
      const before = componentOf(docNow())?.def.canvas;
      const partsOf = (doc) => ({ aspect: boardOf(doc).size.aspect, photo: photoOf(doc).style });
      const was = partsOf(docNow());
      history.applyTemplate(component, { exif: env.exif.s1 });
      const now = partsOf(docNow());
      // What the template says, else the user's own, but not what the one before said (N14).
      for (const key of ["aspect", "photo"]) {
        const says = component.def.canvas?.[key];
        const is = was[key] ?? null;
        const ofBefore = before?.[key] !== undefined && valueEquals(before[key] ?? null, is);
        const expected = says !== undefined ? says : ofBefore ? null : is;
        if (!valueEquals(now[key] ?? null, expected ?? null)) throw new Error(`${key} is ${JSON.stringify(now[key])}, not ${JSON.stringify(expected)}`);
      }
      if (valueEquals(frameOf(docNow()).overrides, {}) === false) throw new Error("a template put on has changes");
    },
    noTemplate() {
      if (random() > 0.3) return;
      history.removeFrame();
      if (Object.keys(docNow().components).length) throw new Error("a template nothing is of stays in the document");
    },
    camera() {
      const at = history.index;
      history.setMockup(pick([{ id: pick(MOCKUPS).id }, { fit: pick(["fill", "contain"]) }, { rotation: pick([0, 90, "auto"]) }, { layout: pick(["screen", "stack"]) }]), { exif: env.exif.s1 });
      if (!frameOf(docNow())?.params.mockup && history.index > at + 1) throw new Error("a camera without one is a step");
    },
    // Outside the document: never a step.
    surroundings() {
      history.commitCurrent();
      const { index, live: { doc } } = history;
      const version = env.version + 1;
      Object.assign(env, pick([
        () => {
          knowExif(pick(Object.values(EXIF)));
          return null;
        },
        () => { const k = pick([1, 1.07]); return { measure: (...args) => measure(...args) * k }; },
        () => ({ logoImage: pick([logoOfNeed, () => null, (need) => (need.brandId ? { src: "data:mine", naturalWidth: 1200, naturalHeight: 200 } : logoOfNeed(need))]) }),
        () => ({ registry: pick([newEnv().registry, undefined]) }),
        () => ({ profile: { author: pick(["A", "B"]) } }),
      ])(), { version });
      seen();
      commit();
      if (history.index !== index || docNow() !== doc) throw new Error("the surroundings are a step");
    },
    boardMoved() {
      const chosen = pick(movable().filter(({ id }) => !isAttached(id)));
      if (!chosen) return;
      const drag = dragOf(chosen.id);
      for (let i = 1; i < 4; i += 1) drag.by(0.01 * i, -0.02 * i);
      commit();
    },
    boardBack() {
      const chosen = pick(movable().filter(({ id }) => !isAttached(id)));
      if (!chosen) return;
      commit();
      const { index, live: { doc } } = history;
      const drag = dragOf(chosen.id);
      for (let i = 1; i < 4; i += 1) drag.by(random() - 0.5, random() - 0.5);
      drag.back();
      commit();
      if (history.index !== index || !docEquals(docNow(), doc)) throw new Error(`a thing on the artboard dragged there and back is a step: ${chosen.id} ${difference(docNow(), doc)}`);
    },
    undoRedo() {
      commit();
      const doc = docNow();
      if (history.index === 0) return;
      history.undo();
      history.redo();
      if (!docEquals(docNow(), doc)) throw new Error("redo gives another document");
    },
    waited: () => history.flushLayerCommit(),
    // Texts, stickers, washes, the user's own on the artboard and a template's elements.
    copied: () => copy(someOf(idsOf(seen()))),
    pasted() {
      paste();
      step(writes.capped());
    },
    drag() {
      const drag = firstDrag();
      for (let i = 1; i < 4; i += 1) drag.by(i * 0.01, 0);
      commit();
    },
    dragBack() {
      const drag = firstDrag();
      drag.by(0.01, 0);
      drag.back();
      commit();
    },
    state: () => record(canvas.any()),
    liveState: () => apply(canvas.any()),
    commit,
    geometry() {
      const name = pick(Object.keys(geometry));
      const next = geometry[name](geometryNow());
      if (name === "sameOnScreen" && !valueEquals(next, geometryNow())) throw new Error("an orientation written in two ways");
      record(cropped(next));
    },
    // The crop panel's buttons.
    turnedByCommand() {
      const command = pick([(from) => turnGeometry(from, 1), (from) => turnGeometry(from, -1), (from) => mirrorGeometry(from, "h"), (from) => mirrorGeometry(from, "v")]);
      history.recordGeometry(command(geometryNow()), pick([undefined, { zoom: 1 + random() }]));
    },
    ruler() {
      const by = random();
      for (let i = 1; i < 5; i += 1) {
        const { angle, crop, ...from } = geometryNow();
        apply(cropped({ ...from, angle: angle + by, crop: { ...crop, w: crop.w * 0.99, h: crop.h * 0.99 } }), { zoom: 1 + by, stash: i === 1 });
      }
      commit();
    },
    rulerBack() {
      const by = random();
      const from = geometryNow();
      for (let i = 1; i < 5; i += 1) apply(cropped({ ...from, angle: from.angle + i * by }));
      apply(cropped(from));
      commit();
    },
    // The crop tool's drags give the document they began on too (useCropTool).
    pan() {
      const by = random();
      const [from, doc] = [geometryNow(), docNow()];
      for (let i = 1; i < 4; i += 1) apply(cropped({ ...from, crop: { ...from.crop, cx: from.crop.cx + i * 0.01 * by } }, { from: doc }), { stash: i === 1, from: doc });
      commit();
    },
    // The crop tool's drag of a side: the geometry it began with, a copy of it, with a crop of
    // another shape on every move.
    cropDrag() {
      const [from, doc] = [structuredClone(geometryNow()), docNow()];
      for (let i = 0; i < 2 + Math.floor(random() * 2); i += 1) {
        apply(cropped({ ...from, crop: { ...from.crop, w: 0.2 + random() * 0.8, h: 0.2 + random() * 0.8 } }, { from: doc }), { stash: i === 0, from: doc });
      }
      commit();
    },
    // And back to where it began: no step, and the step's own margins.
    cropDragBack() {
      commit();
      const doc = docNow();
      const from = structuredClone(geometryNow());
      for (let i = 0; i < 3; i += 1) apply(cropped({ ...from, crop: { ...from.crop, w: 0.2 + random() * 0.8, h: 0.2 + random() * 0.8 } }, { from: doc }), { stash: i === 0, from: doc });
      apply(cropped(structuredClone(from), { from: doc }), { stash: false, from: doc });
      commit();
      if (boardOf(doc).size.pad !== boardOf(docNow()).size.pad) throw new Error("a crop dragged there and back has other margins");
    },
    // The box that cannot grow any more: the drag zooms, and the crop is the same.
    zoomingDrag() {
      const by = random();
      const [from, doc] = [geometryNow(), docNow()];
      apply(cropped(from, { from: doc }), { zoom: 1 + by, from: doc });
      apply(cropped(from, { from: doc }), { zoom: 2 + by, stash: false, from: doc });
      apply(cropped({ ...from, crop: { ...from.crop, cx: from.crop.cx - 0.01 * by } }, { from: doc }), { zoom: 1.5 + by, stash: false, from: doc });
      commit();
    },
    wheel: () => zoomTo(1 + random() * 3),
    undo: () => history.undo(),
    redo: () => history.redo(),
    // A ratio that a tool worked out before something was moved.
    stateOfBefore() {
      const ratio = canvas.ratioOf("1:1");
      step(edits.moved(things()));
      apply(ratio);
    },
    preset() {
      apply(canvas.margins());
      live(edits.framed(things()));
      commit();
    },
    // The LUTs passed with the arrow keys are one step, once that has ended or whatever is next.
    browsed() {
      for (let i = 0; i < 3; i += 1) {
        const lut = canvas.lut();
        history.browse((doc, { head }) => lut(doc, head));
      }
      if (random() < 0.5) history.endBrowse();
    },
    // The arrow keys: held down, or let go of in between.
    nudged() {
      const chosen = pick(movable());
      if (!chosen) return;
      sides.written.add(chosen.id);
      for (let i = 0; i < 3; i += 1) {
        nudged(chosen.id, 1 + random());
        if (random() < 0.3) history.endNudge();
      }
    },
    shown: flagged(setShown, "visible"),
    locked: flagged(setLocked, "locked"),
    renamed() {
      const id = pick(rowIds());
      const name = pick(["", "  Sky ", "Sky", null, "天空"]);
      sides.touched = new Set([id]);
      history.command((doc) => renameNode(doc, id, name));
      const doc = docNow();
      const kind = kindOf(doc, id);
      const expected = (name ?? "").trim() || null;
      if (["photo", "attached", "placed", "instance", "group"].includes(kind) && nodeIn(doc, id).name !== expected) throw new Error(`${id} is called ${nodeIn(doc, id).name}`);
    },
    // Dragged in the panel: all of a parent's children, in another order.
    orderedNodes() {
      const [parent, ids] = pick(ordersOf(docNow()));
      const order = shuffled(ids);
      history.command((now) => orderSiblings(now, parent, order));
      const [, after] = ordersOf(docNow()).find(([id]) => id === parent);
      if (!valueEquals(after, order)) throw new Error(`${parent}'s children are ${after}, not ${order}`);
    },
    stepped() {
      const doc = docNow();
      const ids = someOf(rowIds());
      const by = pick([1, -1]);
      history.command((now) => stepSiblings(now, ids, by));
      const was = new Map(ordersOf(doc));
      ordersOf(docNow()).forEach(([parent, after]) => {
        const before = was.get(parent);
        if (!valueEquals([...after].sort(), [...before].sort())) throw new Error(`stepped, ${before} are ${after}`);
        const chosen = (order) => order.filter((id) => ids.includes(id));
        if (!valueEquals(chosen(after), chosen(before))) throw new Error(`stepped, ${chosen(before)} are in another order`);
      });
    },
    // By kind: the template and one of its elements together, either first, too.
    deletedNodes() {
      const doc = docNow();
      const frame = frameOf(doc);
      const rows = rowIds();
      const of = (kind) => rows.filter((id) => kindOf(doc, id) === kind);
      const elements = of("element");
      const ids = pick([
        someOf(of("attached")),
        someOf(of("placed")),
        someOf(elements),
        frame ? [frame.id] : [],
        frame && elements.length ? shuffled([frame.id, pick(elements)]) : [],
        someOf(rows),
      ].filter((some) => some.length));
      sides.touched = new Set(ids);
      history.command((now) => deleteNodes(now, ids));
      const after = docNow();
      for (const id of ids) {
        const kind = kindOf(doc, id);
        if (["attached", "placed", "group"].includes(kind) && nodeIn(after, id)) throw new Error(`${id} is still there`);
        if (kind === "instance" && frameOf(after)) throw new Error("the template is still there");
        if (kind === "element" && !ids.includes(frame.id) && !frameOf(after).hidden.includes(id.slice("frame/".length))) throw new Error(`${id} is not deleted`);
        if (kind === "photo" && !nodeIn(after, id)) throw new Error("the photo is gone");
      }
    },
    // The inspector's: an element as its template has it, a deleted one back too; all of them.
    restoredElement() {
      const doc = docNow();
      const frame = frameOf(doc);
      const keys = frame ? elementKeys(componentOf(doc)).filter((key) => !(frame.detached ?? []).includes(key)) : [];
      if (!keys.length) return;
      const changed = keys.filter((each) => frame.hidden.includes(each) || Object.hasOwn(frame.overrides, each));
      const key = pick(changed.length && random() < 0.5 ? changed : keys);
      history.command((now) => restoreElement(now, key));
      const after = frameOf(docNow());
      const flags = Object.keys(after.overrides[key] ?? {}).filter((field) => !["visible", "locked"].includes(field));
      if (after.hidden.includes(key) || flags.length) throw new Error(`${key} is not restored: ${flags}`);
    },
    restoredAll() {
      if (!frameOf(docNow())) return;
      history.command(restoreAll);
      const after = frameOf(docNow());
      if (after.hidden.length) throw new Error(`${after.hidden} are still deleted`);
    },
    // The layer inspector's place in front of the subject or behind it.
    occluded() {
      const nodes = attachedOf(docNow());
      if (!nodes.length) return;
      const { id } = pick(nodes);
      const z = pick([1, 1, 0, 0.2, 0.5, 0.8]);
      sides.touched = new Set([id]);
      history.command((doc) => setOcclusion(doc, id, z));
      const node = nodeIn(docNow(), id);
      if ((node.occlusion?.z ?? 1) !== z) throw new Error(`${id} is at ${node.occlusion?.z}, not ${z}`);
    },
    // The panel's Copy: hidden ones too.
    copiedNodes: () => copy(someOf(rowIds())),
  };

  const unusual = {
    remember() {
      stale = remembered();
    },
    // Hidden after a tool read it, and the tool writes what it read: a node, a group, the
    // template's instance (one of its elements deleted first, at times) or an element. Written
    // itself, it is as hidden as it was; of what a tool writes of the others nothing is its.
    staleHidden() {
      const read = things();
      const doc = docNow();
      const frame = frameOf(doc);
      const elements = idsOf(read.filter(({ element }) => element));
      const chosen = pick([
        ...idsOf([...treeOf(photoOf(doc).children), ...ownTreeOf(doc)]).filter((id) => isShownIn(doc, id)),
        ...(frame?.visible ? [frame.id] : []),
        ...elements,
      ]);
      if (!chosen) return;
      const isOf = (id) => id === chosen || (chosen === frame?.id && elements.includes(id)) || !!placeIn(doc, id)?.groups.includes(chosen);
      const drag = read.some((thing) => thing.id === chosen && !isWash(thing)) && startGesture(doc, [chosen], contextNow());
      const touched = [chosen];
      if (chosen === frame?.id && elements.length && random() < 0.5) {
        const gone = pick(elements);
        history.command((now) => deleteNodes(now, [gone]));
        touched.push(gone);
      }
      history.command((now) => setShown(now, [chosen], false));
      const kind = kindOf(docNow(), chosen);
      // As it is now, of what is hidden: the node, the instance, or the element's change and
      // whether it is deleted. A thing that is written itself, but for that.
      const isWritten = random() < 0.4 && read.some(({ id }) => id === chosen);
      const key = chosen.slice("frame/".length);
      const hiddenOf = (now) => (kind === "instance" ? frameOf(now)
        : kind === "element" ? [frameOf(now)?.overrides[key], frameOf(now)?.hidden.includes(key)] : nodeIn(now, chosen));
      const [was, hidden] = [docNow(), hiddenOf(docNow())];
      const given = read.filter(({ id }) => (isWritten ? id === chosen : !isOf(id)));
      const name = pick(isWritten ? ["moved", "sized", "typed", "coloured", "same", "copied"] : ["moved", "sized", "typed", "same", "copied", "added", "deleted", "reordered"]);
      sides.edit = name;
      if (isWritten && name === "moved" && drag) {
        sides.written.add(chosen);
        step(byGesture(drag, { [chosen]: { dx: 0.0037, dy: -0.0011 } }, { judges: "panel" }));
      } else step(edits[name](given));
      sides.touched = new Set([...sides.touched, ...touched]);
      const now = hiddenOf(docNow());
      const isChanged = !valueEquals(now, hidden);
      if (!isWritten && isChanged) throw new Error(`${chosen}, hidden, is written: ${difference(now, hidden)}`);
      if (["moved", "sized"].includes(name) && !isChanged && given.some((thing) => thing.id === chosen && !isWash(thing))) throw new Error(`${chosen}, hidden, is not ${name}`);
      if (isWritten && kind !== "element") {
        const { side } = placeIn(was, chosen);
        const [own, others] = [placeIn(docNow(), chosen), nodeIn(was, chosen)];
        const written = Object.keys({ ...own.node, ...others }).filter((field) => !valueEquals(own.node[field], others[field]));
        const may = own.side === side ? FIELDS_OF[name](others.type) : null;
        const more = may && written.filter((field) => !may.includes(field));
        if (more?.length) throw new Error(`${chosen}, hidden and ${name}, has another ${more}`);
      }
      if (seen().some(({ id }) => isOf(id))) throw new Error(`${chosen} is hidden and seen`);
      moved.stale += 1;
      if (isWritten) moved.hiddenWritten += 1;
    },
    // What a tool read a while ago, and writes now: to what is still there of it.
    staleLayers() {
      const name = pick(["moved", "sized", "typed", "putBehind", "same", "copied", "added", "deleted"]);
      sides.edit = name;
      step(name === "moved" ? staleMove({ judges: "panel" }) : edits[name](staleThings()));
    },
    staleLive() {
      live(random() < 0.5 ? staleMove({ judges: "drag" }) : edits.copied(staleThings()));
      commit();
    },
    // A drag of the crop tool's that began then goes on now: with all the state it began with.
    staleState() {
      const write = pick([canvas.any(), ...[geometry.turned, geometry.flippedX].map((turn) => cropped(turn(photoOf(stale.doc).geometry)))]);
      record((doc, head) => write(cropped(photoOf(stale.doc).geometry, { from: stale.doc })(doc, head), head));
    },
    dragUndone() {
      const drag = firstDrag();
      drag.by(0.01, 0);
      history.undo();
      drag.by(0.02, 0);
      commit();
    },
    dragTurned() {
      const drag = firstDrag();
      drag.by(0.01, 0);
      record(cropped(geometry.turned(geometryNow())));
      drag.by(0.02, 0);
      commit();
    },
    // All of it deleted, live, and there again: what is there, or the same of others.
    clearedAndBack() {
      const doc = docNow();
      live(writes.without(idsOf(seen())));
      live(pick([() => doc, backAgain(doc)]));
      sides.touched.clear();
      commit();
    },
    behindAndBack() {
      const on = things().filter((thing) => isAttached(thing.id) && !isWash(thing));
      live((doc, head) => on.reduce((now, thing) => writes.behind(thing, 0.2)(now, head), doc));
      live((doc, head) => on.reduce((now, thing) => writes.behind(thing, thing.occlusion?.z ?? 1)(now, head), doc));
      commit();
    },
    softenedAndBack() {
      const { feather } = history;
      for (const value of [0.11, 0.25, feather]) soften(value);
      commit();
    },
    // All there is on the photo taken off it at once, hidden and in groups too, and the
    // softness as it was or as a photo's begins.
    photoCleared() {
      const others = seen().filter(({ id }) => !isAttached(id));
      const keepsFeather = random() < 0.5;
      history.command((doc) => {
        const bare = photoOf(doc).children.reduce((left, { id }) => removeNode(left, id), doc);
        return patchFeather(bare, keepsFeather ? featherOf(bare) : DEFAULT_FEATHER);
      });
      if (!sameOnes(seen(), others)) throw new Error(`other things are left than were on the artboard: ${difference(seen(), others)}`);
    },
    // While it waits, things go behind the subject or come in front again.
    softenedInARun() {
      soften();
      if (random() < 0.5) live(edits.putBehind(things()));
      if (random() < 0.5) soften();
      if (random() < 0.3) carryTo();
    },
    // Things there and back while the photo is, too.
    movedAndBackAtAnAngle() {
      history.flushLayerCommit();
      const [from, doc] = [geometryNow(), docNow()];
      apply(cropped({ ...from, angle: from.angle + 3.3 }, { from: doc }), { from: doc });
      const drag = firstDrag();
      drag.by(0.01, 0);
      drag.back();
      apply(cropped(from, { from: doc }), { from: doc });
      commit();
    },
    clearedAndBackTurned() {
      const [from, doc] = [geometryNow(), docNow()];
      apply(cropped({ ...from, orient: turnGeometry(from, 1).orient }, { from: doc }), { from: doc });
      live(writes.without(idsOf(seen())));
      live(backAgain(doc));
      sides.touched.clear();
      apply(cropped(from, { from: doc }), { from: doc });
      commit();
    },
    ratioUndone() {
      zoomTo(1 + random() * 3);
      record(cropped({ ...geometryNow(), aspect: pick(["free", "1:1", "4:5"]), customAspect: null }));
      zoomTo(1);
      history.undo();
    },
    zoomedPanUndone() {
      const by = random();
      zoomTo(1 + by * 5);
      const { crop, ...from } = geometryNow();
      apply(cropped({ ...from, crop: { ...crop, cx: crop.cx + 0.001 * by } }));
      commit();
      history.undo();
    },
    // Another of them, or another field of it: the run before it is a step of its own.
    twoRuns() {
      const [first] = movable();
      if (!first) return;
      sides.written.add(first.id);
      for (const signature of ["a", "b"]) {
        const by = 1 + random();
        if (random() < 0.5) nudged(first.id, by);
        else run(signature, moving(first.id, { dx: by * 0.01 }, { judges: "panel" }));
      }
      commit();
    },
    carriedInARun() {
      const [first] = movable();
      if (first) run("a", edits.moved([first]));
      carryTo();
      if (random() < 0.5) history.flushLayerCommit();
    },
    // Zoomed while a crop is on its way: that zoom is not the step's it began on.
    zoomedOnTheWay() {
      const { crop, ...from } = geometryNow();
      apply(cropped({ ...from, crop: { ...crop, cx: crop.cx + 0.01 } }));
      zoomTo(1 + random() * 3);
      apply(cropped({ ...from, crop: { ...crop, cx: crop.cx + 0.02 } }));
      commit();
      history.undo();
    },
    // EditorOverlay's: with nothing to reset only the zoom goes back.
    reset() {
      const untouched = photoOf(history.untouched.doc).geometry;
      if (sameGeometryAs(geometryNow(), untouched)) zoomTo(1);
      else record(cropped(untouched), { zoom: 1 });
    },
    // The same said otherwise is the very document.
    unsaid() {
      const doc = docNow();
      if (canvas.inOtherWords(doc, history.steps[history.index].doc) !== doc) throw new Error(`the same in other words is another: ${difference(canvas.inOtherWords(doc), doc)}`);
      record(canvas.inOtherWords);
      const { mockup } = frameOf(docNow())?.params ?? {};
      if (mockup) history.setMockup({ layout: "screen", exposure: 0, ...mockup }, { exif: env.exif.s1 });
    },
    // The artboard section's export size: whatever is asked is kept (it is capped as it is saved).
    exportScaled() {
      const scale = pick([{ mode: "native" }, { mode: "long-edge", px: 2048 }, { mode: "long-edge", px: 4096 }, { mode: "long-edge", px: 1 + Math.floor(random() * 9000) }]);
      history.command((doc) => setExportScale(doc, scale));
      if (!valueEquals(boardOf(docNow()).export.scale, scale)) throw new Error(`the export's scale is not ${JSON.stringify(scale)}`);
    },
    // The split tool's (useSplitTool): a ratio, a count, the default region again, each a
    // step; and a region dragged, live and then a step as it is let go. The artboard's shape
    // changed later puts a dragged one back to the default (slices.keepSlices).
    sliceAspect() {
      const aspectKey = pick(["3:4", "1:1", "9:16", "custom"]);
      const custom = aspectKey === "custom" && random() < 0.5 ? { w: 1 + Math.floor(random() * 20), h: 1 + Math.floor(random() * 20) } : null;
      history.command((doc) => setSliceAspect(doc, aspectKey, custom, history.layoutOf(doc)));
    },
    sliceCount: () => history.command((doc) => setSliceCount(doc, pick([null, 2, 3, 5]), history.layoutOf(doc))),
    sliceReset: () => history.command((doc) => resetSliceRegion(doc)),
    sliceDragged() {
      const x = random() * 0.3;
      const y = random() * 0.3;
      for (const by of [0.1, 0.2, 0.3]) history.applyDoc((doc) => setSliceRegion(doc, { x, y, w: 0.3 + by * random(), h: 0.4 + by * random() }));
      commit();
    },
  };

  const rare = {
    carried: () => carryTo(),
    // The photo's own ratio the other way round, as an older edit has it: it follows the photo.
    turnedArtboard() {
      const doc = docNow();
      if (boardOf(doc).size.mode !== "hug" || !resolveArtboard(doc, env).photo) return;
      history.command((now) => turnedBoard(now, (of) => resolveArtboard(of, env)));
    },
    // An element made one's own, where it is (detachElement); one of no picture or a wash is not.
    detached() {
      const doc = docNow();
      const frame = frameOf(doc);
      if (!frame) return;
      const layout = resolveArtboard(doc, env);
      const keys = (layout.resolved[frame.id] ?? []).filter((part) => detachableOf(doc, layout, part.element).ok).map(({ element }) => element);
      if (!keys.length) return;
      const key = pick(keys);
      let id;
      do {
        id = `detached-${(sides.detachedIds += 1)}`;
      } while (isTaken(doc, id));
      sides.touched = new Set([`${frame.id}/${key}`]);
      history.command((now) => detachElement(now, key, { env, seen: layOutColoured(now, env), id, blobs: history.blobs }));
      const after = docNow();
      if (!frameOf(after).detached.includes(key) || !isTaken(after, id)) throw new Error(`${key} is not detached as ${id}`);
    },
    rendition() {
      const s1 = pick(RENDITIONS);
      if (random() < 0.7) carryTo(s1);
      showRendition(s1);
    },
    burst() {
      for (let i = 0; i < 8; i += 1) record(cropped({ ...geometryNow(), crop: { cx: 0.4 + random() * 0.2, cy: 0.5, w: 0.3, h: 0.3 } }));
    },
    open() {
      photo.s1 = S1;
      sides.files = new Map([[ORIGINAL, null]]);
      history.end();
      moved.fromPhoto.clear();
      clip.keys = new Set();
      history.seed({ ...photo, slices: initialSlices({ aspectKey: pick(["3:4", "1:1"]) }) });
      if (random() < 0.9) step(writes.first());
      if (!stale || random() < 0.7) stale = remembered();
    },
  };

  // What makes groups: some of one side in one, a group's own put in its place, and one with
  // nothing in it, as an edit that was saved can have.
  const newGroup = () => createGroup({ id: newGroupId(), name: pick([null, "Sky"]), opacity: pick([100, 100, 40, 0]), visible: random() < 0.9, locked: random() < 0.1 });
  const ofGroups = {
    grouped() {
      const doc = docNow();
      const [, ids] = pick(ordersOf(doc));
      const chosen = ids.filter((id) => ["attached", "placed", "group"].includes(kindOf(doc, id)) && groupDepthOf(nodeIn(doc, id)) < 3 && random() < 0.5);
      if (!chosen.length) return;
      const group = newGroup();
      history.command((now) => gathered(now, chosen, group));
      const made = nodeIn(docNow(), group.id);
      if (!valueEquals(idsOf(made.children), chosen)) throw new Error(`${group.id} has ${idsOf(made.children)}, not ${chosen}`);
      if (isAttached(group.id)) moved.groupedOnPhoto += 1;
      else moved.groupedOnBoard += 1;
      if (made.children.some(isGroup)) moved.nested += 1;
    },
    ungrouped() {
      const doc = docNow();
      const group = pick(groupsOf(doc));
      if (!group || random() < 0.3) return;
      const { parent } = placeIn(doc, group.id);
      history.command((now) => withChildren(now, parent.id, childrenOf(now, parent.id).flatMap((node) => (node.id === group.id ? group.children : [node]))));
    },
    groupEmpty() {
      if (random() < 0.7) return;
      const [parent] = pick(ordersOf(docNow()));
      const group = newGroup();
      history.command((now) => withChildren(now, parent, [...childrenOf(now, parent), group]));
    },
    // Copied, with groups or not, and pasted at once: grouped as it was, but for the groups that
    // are empty.
    pastedGrouped() {
      const ids = someOf(rowIds());
      const isCopied = history.canCopy(ids);
      copy(ids);
      if (seen().length > MOST) return;
      paste({ isJustCopied: isCopied });
    },
  };

  // What the photo is drawn from: a repaint that has come, a version with what was on it, and
  // back to those there are.
  const newMade = (s1Aspect) => {
    const sid = history.newSid();
    if (sides.files.has(sid)) throw new Error(`${sid} is another picture's name`);
    sides.files.set(sid, `/made/${sid}.png`);
    knowExif(env.exif[ORIGINAL]);
    return { sid, source: { assetId: null, path: sides.files.get(sid), s1Aspect }, via: pick(["repaint", "flatten"]), at: "2026-12-23T09:00:00.000Z", job: null };
  };
  const anotherSid = () => pick(sourceRowsOf(docNow()).filter(({ inUse }) => !inUse))?.sid;
  // Whether the crop is all in the photo: those here are at random. And as it is on another.
  const isInside = (doc) => {
    const own = photoOf(doc).geometry;
    const { w, h } = readSize(doc, photo);
    const s2 = d4Dims(own.orient, w, h);
    return cropFits(own, s2, 1e-9 * Math.min(s2.w, s2.h));
  };
  // Whether it is as large as there is room for in the photo: a larger one, held inside, is it.
  const isAsLargeAsItGoes = (doc) => {
    const { crop, angle, orient } = photoOf(doc).geometry;
    const { w, h } = previewSize(sourceEntry(doc).s1Aspect);
    const { w: width, h: height } = d4Dims(orient, w, h);
    const held = settle({ crop: { ...crop, w: crop.w * 1.001, h: crop.h * 1.001 }, zoom: 1, angle }, { width, height });
    return !farApart(held.crop, crop);
  };
  const change = (make) => {
    history.changeSource(make);
    if (!docEquals(docNow(), history.steps[history.index].doc)) throw new Error("another picture that is no step");
  };
  const take = (picture) => {
    change((doc) => takeSource(doc, picture));
    if (sourceIdOf(docNow()) !== picture.sid) throw new Error(`${picture.sid} is not taken`);
  };
  const ofPictures = {
    tookPicture: () => take(newMade(pick(PICTURES))),
    // Taken, undone and another one taken: that is another picture's name.
    tookAnother() {
      commit(); // what the undo is to come back to
      ofPictures.tookPicture();
      history.undo();
      ofPictures.tookPicture();
    },
    usedPicture() {
      const { sid } = pick(sourceRowsOf(docNow()));
      change((doc) => switchSource(doc, sid));
      if (sourceIdOf(docNow()) !== sid) throw new Error(`${sid} is not used`);
    },
    // Its file is another by now, of another shape.
    usedReplaced() {
      const sid = anotherSid();
      if (!sid) return;
      const w = 1200 * pick(PICTURES);
      change((doc) => switchSource(doc, sid, { size: { w, h: 1200 } }));
      if (sid !== ORIGINAL && Math.abs(sourceEntry(docNow()).s1Aspect / (w / 1200) - 1) > 0.00501) throw new Error(`${sid} has the shape it had`);
    },
    // Another picture and home again: every number that is there. But a crop that was larger on
    // the picture it was made on, and was held inside a rendition of another shape, is as large as
    // there is room for in this one, if only by a digit (photoSources.carriedOver).
    pictureAndBack() {
      commit();
      const doc = docNow();
      const [own, other] = [sourceIdOf(doc), anotherSid()];
      if (!other) return;
      change((now) => switchSource(now, other));
      change((now) => switchSource(now, own));
      const [was, is] = [doc, docNow()].map(photoOf);
      const nodes = difference(is.children, was.children);
      if (nodes) throw new Error(`on ${other} and back on ${own}, what is attached is elsewhere: ${nodes}`);
      const crop = isInside(doc) && difference(is.geometry, was.geometry);
      const isHeldAnew = () => rerendered.has(was.geometry) && isAsLargeAsItGoes(docNow()) && !difference({ ...is.geometry, crop: was.geometry.crop }, was.geometry);
      if (crop && !isHeldAnew()) throw new Error(`on ${other} and back, the crop is another: ${crop}`);
      moved.home += 1;
    },
    // What EditorOverlay does once the new picture is shown, and an undo and a redo after it.
    // (The photo's own rendition is the one there was: a picture made of it is none.)
    pictureUndone() {
      commit();
      // The same edit as the step, as another object: an undo gives the step's.
      if (docNow() !== history.steps[history.index].doc) return;
      const picture = newMade(pick(PICTURES));
      const all = () => ({ document: [docNow()], layout: [history.layoutOf(docNow())], things: seen() });
      const expectSeen = (were, when) => {
        const now = all();
        for (const what of Object.keys(were)) if (!sameOnes(now[what], were[what])) throw new Error(`${when}, the ${what} is another`);
      };
      const before = all();
      const { index } = history;
      take(picture);
      history.setPhoto({ s1: photo.s1, source: { path: sides.files.get(ORIGINAL) } });
      const after = all();
      if (history.index !== Math.min(index + 1, 79)) throw new Error("a picture taken is not one step");
      history.undo();
      expectSeen(before, "undone");
      history.redo();
      expectSeen(after, "done again");
    },
  };
  return { usual, unusual, rare, ofGroups, ofPictures };
}

// The fields of a node that a write of it by its name can change, with those that keep it where
// it is as large as that makes it.
const FIELDS_OF = {
  same: () => [],
  copied: () => [],
  // And a camera's logo that is seen as another than it was put there as is that one from then on.
  moved: (type) => ["anchor", "place", ...(type === "image" ? ["natural", "pixels", "height"] : [])],
  sized: (type) => [...LAYER_SIZE_FIELDS[type] ?? [], "scale", "height", "width", "place", "opacity", "natural", "pixels"],
  typed: () => ["text", "bind"],
  coloured: () => ["fillColor", "autoColor"],
};

// The document with what `doc` has on the photo and on the artboard, all of it others that are
// the same.
const backAgain = (doc) => (now) => {
  const nodes = boardOf(doc).children.map((node) => (node.type === "instance" ? node : structuredClone(node)));
  const [photo, { children, masks }] = [photoOf(now), nodes.find(({ id }) => id === photoOf(doc).id)];
  return setBoardChildren(now, nodes.map((node) => (node.id === photo.id ? { ...photo, children, masks } : node)));
};

// ── What there is of a document ──────────────────────────────────────────────

// What has an order: [parent, ids], the children of the photo, what is on the artboard over
// it, and what each group has in it.
const ordersOf = (doc) => [
  [photoOf(doc).id, idsOf(photoOf(doc).children)],
  [boardOf(doc).id, idsOf(boardOf(doc).children).filter((id) => id !== photoOf(doc).id)],
  ...groupsOf(doc).map(({ id, children }) => [id, idsOf(children)]),
];

// All of what is drawn but the photo, the lowest first, hidden ones too: a template's elements on
// the photo, what is attached to it, and what is over it.
function drawnIn(doc, { resolved }) {
  const parts = resolved[frameOf(doc)?.id] ?? [];
  return [
    ...idsOf(parts.filter(({ place }) => !place)), ...idsOf(attachedOf(doc)),
    ...leavesOf(boardOf(doc).children).flatMap((node) => {
      if (node.id === photoOf(doc).id) return [];
      return node.type === "instance" ? idsOf(parts.filter(({ place }) => place)) : [node.id];
    }),
  ];
}

// The sizes of a thing as a panel shows them, those it says.
const sizesOf = (thing) => Object.fromEntries([...LAYER_SIZE_FIELDS[thing.type] ?? [], "width"].filter((field) => thing[field] !== undefined).map((field) => [field, thing[field]]));

// How a copy looks otherwise than what it is of did, or null. How large it is and where are no
// part of it, and neither is a colour that goes by what is behind it, nor, once the photo's data
// can be others, what words say that are bound and which shape its camera's logo has.
function lookApart(copy, thing, { isJustCopied }) {
  const sizes = [...LAYER_SIZE_FIELDS[thing.type] ?? [], "width"];
  const colours = copy.side === "board" && copy.autoColor !== false ? ["fillColor", "shadowColor"] : [];
  const fields = [
    ...looksOf(thing).filter((field) => !sizes.includes(field) && !colours.includes(field)),
    ...(isText(thing) && (isJustCopied || !thing.bind) ? ["text"] : []), ...(isPicture(thing) ? ["generation", ...(isJustCopied || !logoRefOfPicture(thing) ? ["natural"] : [])] : []),
  ];
  // How deep it is, on the photo, and whether its colour is one that was picked. (A wash is in
  // front of the subject.)
  const own = (one) => (thing.element || isWash(thing) ? null : { z: one.occlusion?.z ?? 1, isPicked: one.autoColor === false });
  const of = (one) => ({ ...Object.fromEntries(fields.map((field) => [field, one[field] ?? null])), ...own(one) });
  return difference(of(copy), of(thing));
}

// How a thing looks, as it is shown, in numbers that are what it is there. The glow of an element
// of a camera that is hidden is shown as wide as a new one's, whatever artboard it is read in, and
// that is not what it is there.
function sayable(doc, shown) {
  const { visible, params } = frameOf(doc) ?? {};
  const { glowBlur, ...look } = lookOf(shown);
  return glowBlur === undefined || (shown.element && visible === false && params.mockup) ? look : { ...look, glowBlur };
}

// Whether its colour is the ground's where it is off the photo: none was picked for it, nor for an
// element, which can be there by its place too.
function goesByGround(doc, shown) {
  if (!shown.element) return !!shown.place && shown.autoColor !== false;
  const { autoColor, fillColor } = frameOf(doc).overrides[shown.element] ?? {};
  return autoColor !== false && fillColor == null;
}

// What is wrong with a panel's write (setLook, setWords) of a thing, `given` in the numbers it
// shows, or null. What was given is what it shows from then on, and it shows all the rest as it
// did, where it was; all the others are the nodes they were. And all of it as it was, written over
// that, is the edit there was: there and back is no step.
function writtenApart(was, now, id, given, { contextOf, head }) {
  const shownIn = (doc) => shownNode(doc, id, contextOf(doc));
  const [before, after] = [was, now].map(shownIn);
  const isOther = (field) => given[field] !== undefined && !!farApart(given[field], before[field] ?? null);
  const isLogo = !!logoRefOfPicture(before);
  // Which picture an element has is the template's to say, but for a logo.
  const isRepictured = !!given.source && (isLogo || !before.element);
  const isTyped = isOther("text");

  const { source, natural, generation, tint, pixels: _pixels, ...look } = given;
  const expected = {
    ...lookOf(before), ...look,
    ...(isText(before) ? { bind: isTyped ? null : before.bind ?? null } : null),
    ...(isPicture(before) ? { source: isRepictured ? source : before.source, ...(isRepictured && (isLogo ? { tint } : { natural, generation })) } : null),
  };
  // What goes by the ground can be of another colour now, as it reaches over another part of it,
  // and a camera's logo there is of the ground's whichever is picked. And on the artboard another
  // picture is as high as the one before, not as wide.
  const byGround = goesByGround(was, before) ? ["fillColor", "shadowColor"].filter((field) => !isOther(field)).concat(before.element ? [] : "tint") : [];
  const unsaid = [...byGround, ...(isRepictured && after.place ? ["width"] : [])];
  for (const [field, value] of Object.entries(expected)) {
    const far = !unsaid.includes(field) && farApart(after[field] ?? null, value ?? null);
    if (far) return `another ${field}${far}`;
  }
  if (now === was) return null;
  // A colour picked is the user's, but where that makes it the step's own again.
  const isHeads = !!head && nodeIn(head, id) === nodeIn(now, id);
  if (!after.element && isOther("fillColor") && !isHeads && goesByGround(now, after)) return "it goes by the ground";

  const others = (doc) => [...attachedOf(doc), ...ownOf(doc)].filter((node) => node.id !== id);
  if (!sameOnes(others(now), others(was))) return "others are other nodes";
  const changesOf = (doc) => ({ ...frameOf(doc)?.overrides, [before.element]: null });
  if (!valueEquals(changesOf(now), changesOf(was))) return "other elements are changed";

  if (after.anchor && !after.element) {
    const at = difference([after.anchor, after.occlusion], [before.anchor, before.occlusion]);
    if (at) return `somewhere else on the photo${at}`;
  } else if (isOther("width") || isOther("rotation") || (isRepictured && (isLogo || isHandwriting(before)))) {
    const [from, to] = [was, now].map((doc) => roundOf(layoutShowing(doc, id, contextOf(doc)).boxes[id].quad));
    if (Math.hypot(to.cx - from.cx, to.cy - from.cy) > 1e-6) return "its middle is somewhere else";
  } else if (after.place) {
    // Longer, or of another size, it is where it was pinned, or by the step's own pin.
    for (const axis of ["h", "v"]) {
      const isPinnedAs = (one) => !farApart(after.place[axis] ?? null, one?.place?.[axis] ?? null);
      if (!isPinnedAs(before) && !(head && isPinnedAs(shownIn(head)))) return `another pin ${JSON.stringify(after.place)}`;
    }
  }

  const own = sayable(was, before);
  if (source || (isTyped && before.bind) || (given.glowBlur !== undefined && !("glowBlur" in own))) return null;
  const options = { ctx: contextOf(now), head: was };
  const back = isTyped ? setWords(now, id, before.text, options) : setLook(now, id, own, options);
  return docEquals(back, was) ? null : `there and back is another ${difference(back, was)}`;
}

// ── What an operation is ─────────────────────────────────────────────────────

const SLICE_OPS = ["sliceAspect", "sliceCount", "sliceReset", "sliceDragged"];
const PICTURE_OPS = ["tookPicture", "tookAnother", "usedPicture", "usedReplaced", "pictureAndBack", "pictureUndone"];
const COPIES = ["copied", "copiedNodes"];
// What changes the photo's geometry and nothing else.
const TURNS = ["geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "cropDrag", "cropDragBack", "zoomingDrag", "burst", "reset"];

// What leaves what is attached to the photo alone, whichever way up it is: the very nodes. What
// leaves all there is to see the same, each the very object it was, where there is nothing on the
// artboard (that is where the photo is). And what leaves the photo and the artboard alone.
const SAME_NODES = new Set([...TURNS, "staleState", "restoredElement", "restoredAll", "exportScaled", "turnedArtboard", "browsed", ...SLICE_OPS]);
const SAME_SEEN = new Set(["state", "liveState", "browsed", "wheel", "commit", "unsaid", ...SLICE_OPS, "softened", "softenedAndBack", ...COPIES]);
const SAME_STATE = new Set([
  "softened", "softenedAndBack", "photoCleared", "drag", "dragBack", "boardMoved", "boardBack", "dragOut", "dragIn", "outAndBack", "outThenIn", "nudged",
  "waited", "layers", "coalesced", "twoRuns", "staleLayers", "staleLive", "clearedAndBack", "behindAndBack", ...COPIES, "pasted", "pastedGrouped", ...SLICE_OPS,
]);
// What leaves one's own on the artboard alone, and what is changed of the template.
const SAME_CHANGES = new Set([
  ...TURNS, "camera", "surroundings", "state", "liveState", "browsed", "softened", "occluded", "exportScaled", "turnedArtboard", ...SLICE_OPS, ...PICTURE_OPS,
]);
const SAME_OWN = new Set([...SAME_CHANGES, "template", "noTemplate", "restoredElement", "restoredAll"]);
// What changes the photo's geometry and nothing else, or the picture it is drawn from: a
// frame around a camera has as many of its units of margin after it (9.2 #2). And what
// carries the crop over to another rendition, which cuts the same of the picture: the very
// margins there were.
const UNITS_KEPT = new Set([...TURNS, ...PICTURE_OPS]);
const PAD_KEPT = new Set(["carried", "rendition"]);
// What is no step, where nothing was waiting to be one.
const NO_STEP = new Set([
  "dragBack", "outAndBack", "rulerBack", "cropDragBack", "clearedAndBack", "behindAndBack", "softenedAndBack", "movedAndBackAtAnAngle", "clearedAndBackTurned", "unsaid",
  "commit", "waited", "wheel", ...COPIES, "carried", "rendition",
]);
// What leaves the edit as it is, whatever it does on the way. All the others change it, at
// times at least (idleIn).
const CHANGES_NOTHING = new Set([
  "dragBack", "boardBack", "outAndBack", "rulerBack", "cropDragBack", "clearedAndBack", "behindAndBack", "softenedAndBack", "movedAndBackAtAnAngle", "clearedAndBackTurned",
  "unsaid", "commit", "waited", "wheel", ...COPIES, "surroundings", "undoRedo", "remember", "pictureAndBack", "layers:same", "layers:copied", "layers:halfFramed", "coalesced:same",
]);

// What goes back and forth in the steps, or opens another photo: what is there after it is what
// a step has.
const GOES_BACK = new Set(["undo", "redo", "undoRedo", "dragUndone", "ratioUndone", "zoomedPanUndone", "zoomedOnTheWay", "open"]);
// What a hidden node, of the photo's or on the artboard, is there after (it is not drawn): all
// but those, the photo cleared, and what is done to those it names (`touched`). What it is: all
// but those, a crop carried over to another rendition or picture, and what is written of it.
const LOSES_HIDDEN = new Set([...GOES_BACK, "ungrouped", "photoCleared"]);
// What puts another template on, takes it away or changes its camera: the template's and
// its elements' hidden ones go with it.
const CHANGES_FRAME = new Set(["template", "noTemplate", "camera"]);
// Restored, an element hidden by its own eye stays hidden, with nothing else changed of it.
const ALTERS_HIDDEN = new Set([...LOSES_HIDDEN, "carried", "rendition", "softenedInARun", "carriedInARun", "restoredElement", "restoredAll", ...PICTURE_OPS]);

// ── What holds of a history, whatever was done to it ─────────────────────────

// Texts, stickers and handwriting go between the photo and the artboard; words bound to
// the photo's data, logos and washes never do.
const mayMove = (node) => (["text", "image"].includes(node.type) || isShape(node)) && !node.bind && !["brand-logo", "personal-logo"].includes(node.source?.kind);

const sidesOf = (doc) => [attachedOf(doc), ownOf(doc)].map((nodes) => new Map(nodes.map((node) => [node.id, node])));

/**
 * What a write took off the photo, or put onto it (docs/edit-document.md, 13.3 item 8): only what
 * a gesture moved, by where that has it on the artboard as it was laid out when it began. What
 * the photo had then goes off it into a margin only, none of it on the photo and some of it on the
 * artboard, and else is the photo's, also on the way back where it was. What the artboard had then
 * comes onto the photo only all of it: in a drag what was not all on it, and what a drag took off
 * the photo while it is open (`moved.fromPhoto`) anyhow.
 * @param {object|null} going  { gesture, moves, options } of the write, if it went by one
 */
function expectMoves(was, now, going, { moved, report, crossed }, fail) {
  const [[wasOn, wasOff], [nowOn, nowOff]] = [was, now].map(sidesOf);
  const { gesture, moves = {}, options } = going ?? {};
  const atOf = (id) => {
    const { layout } = gesture.ctx;
    const { quad } = gesture.items.find((item) => item.id === id);
    const { dx = 0, dy = 0 } = moves[id];
    const [w, h] = [dx * layout.size.w, dy * layout.size.h];
    return {
      ...roundOf(quad.map(([x, y]) => [x + w, y + h])), isStill: !w && !h, room: roomIn(quad, layout.photo.box),
      photo: layout.photo.box, artboard: artboardOf(layout), began: placeIn(gesture.doc, id).side,
    };
  };
  // What may go is said of it as the gesture begins: an undo in the middle of it can have given
  // words the photo's data back since.
  const mayHaveMoved = (id, node) => mayMove(node) || mayMove(nodeIn(gesture.doc, id));
  for (const [id, node] of wasOn) {
    if (!nowOff.has(id)) continue;
    if (!moves[id]) fail(`${id} went off the photo, and nothing moved it`);
    if (!mayHaveMoved(id, node)) fail(`${id} went off the photo, which a ${node.type} like it never does`);
    const at = atOf(id);
    if (at.began === "photo" && nowOff.get(id).autoColor) fail(`${id} came off the photo and takes the ground's colour`);
    if (at.began === "photo" && isClearOf(at, at.artboard)) fail(`${id} went off the photo all past the artboard's edge, in no margin`);
    if (at.began === "photo" && isMiddleIn(at, at.photo)) fail(`${id} went off the photo with its middle on it`);
    crossed.add(id);
    moved.fromPhoto.add(id);
    report.off += 1;
  }
  for (const [id, node] of wasOff) {
    if (!nowOn.has(id)) continue;
    if (!moves[id]) fail(`${id} came onto the photo, and nothing moved it`);
    if (!mayHaveMoved(id, node)) fail(`${id} came onto the photo, which a ${node.type} like it never does`);
    const at = atOf(id);
    if (at.began === "board") {
      if (!moved.fromPhoto.has(id) && options.judges !== "drag") fail(`${id} came onto the photo, which no drag took it off`);
      if (!moved.fromPhoto.has(id) && at.room > 1e-6) fail(`${id}, all on the photo as it was dragged, came onto it`);
      if (isMiddleOff(at, at.photo)) fail(`${id} came onto the photo with its middle off it`);
    } else if (!at.isStill && isClearOf(at, at.photo) && isMiddleIn(at, at.artboard)) fail(`${id} came back onto the photo from a margin`);
    crossed.add(id);
    report.on += 1;
  }
}

// Where a gesture has what it moves, and that it leaves all the others the very nodes they were.
// Not where anything else was done since it began, or the photo is turned or cut by now, or the
// artboard of another size, or a font came: the place is as it was then, and is written on what
// there is.
const leftBy = new WeakMap(); // gesture → the document its last move left
function expectPlaced(was, now, { gesture, moves }, { history, env }, fail) {
  for (const node of [...attachedOf(was), ...ownOf(was)]) if (!moves[node.id] && placeIn(now, node.id)?.node !== node) fail(`${node.id} is another, with ${Object.keys(moves)} moved`);
  const isItsOwn = was === (leftBy.get(gesture) ?? gesture.doc);
  leftBy.set(gesture, now);
  if (!isItsOwn || gesture.ctx.version !== env.version) return;
  const { layout: began } = gesture.ctx;
  const ctx = history.contextOf(now);
  if (photoOf(gesture.doc).geometry !== photoOf(now).geometry || !valueEquals([began.size, began.photo.box], [ctx.layout.size, ctx.layout.photo.box])) return;
  for (const { id, center, kind } of gesture.items) {
    const { dx, dy } = moves[id];
    // An element that is another template's by now, or deleted, is none of it.
    if (dx === undefined || (kind === "element" ? frameOf(gesture.doc).component !== frameOf(now)?.component || !ctx.layout.boxes[id] : !placeIn(now, id))) continue;
    const { cx, cy } = roundOf(quadOf(now, id, ctx));
    const far = Math.hypot(cx - center.x - dx * began.size.w, cy - center.y - (dy ?? 0) * began.size.h);
    if (far > 1e-6) fail(`${id} is ${far} from where it was moved to`);
  }
}

// Whatever was done, a thing is on the side it was on, but for what a gesture took across
// (`crossed`); and what is on the artboard is in front of the subject.
function expectParents(name, was, now, crossed, fail) {
  for (const node of ownOf(now)) if (node.occlusion) fail(`${node.id} is behind the subject on the artboard`);
  if (GOES_BACK.has(name)) return;
  const [[wasOn, wasOff], [nowOn, nowOff]] = [was, now].map(sidesOf);
  const across = [...[...wasOn.keys()].filter((id) => nowOff.has(id)), ...[...wasOff.keys()].filter((id) => nowOn.has(id))];
  const others = across.filter((id) => !crossed.has(id));
  if (others.length) fail(`${name} took ${others} between the photo and the artboard`);
}

// Where two values differ first, or null.
function difference(actual, expected, path = "") {
  if (valueEquals(actual, expected)) return null;
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of Object.keys({ ...actual, ...expected })) {
      const found = difference(actual[key], expected[key], `${path}.${key}`);
      if (found) return found;
    }
  }
  return `${path}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
}

// Where two values differ first by more than the last digits, or null.
function farApart(actual, expected, path = "") {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)) ? null : `${path}: ${actual}, expected ${expected}`;
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of Object.keys({ ...actual, ...expected })) {
      const found = farApart(actual[key], expected[key], `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }
  return valueEquals(actual, expected) ? null : `${path}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
}

// The document with what is in its groups in their place, hidden with them.
function ungrouped(doc) {
  const out = (nodes) => nodes.flatMap((node) => {
    if (!isGroup(node)) return node.id === photoOf(doc).id ? [{ ...node, children: out(node.children) }] : [node];
    return out(node.children).map((child) => (node.visible ? child : { ...child, visible: false }));
  });
  return groupsOf(doc).length ? { ...doc, artboards: [{ ...boardOf(doc), children: out(boardOf(doc).children) }] } : doc;
}

// The corners of a thing by its point of the photo, and by the whole layout, which goes by the
// photo's sides in whole px: a thousandth of R is less than either would be seen by.
function alikeQuads(actual, expected, id, fail) {
  const far = Math.max(...actual.map(([x, y], i) => Math.hypot(x - expected[i][0], y - expected[i][1])));
  if (!(far < 1e-3)) fail(`${id} is ${far} from where it is laid out`);
}

// Of all the numbers of two values that are the same, how far apart they are at most.
function furthestApart(actual, expected) {
  if (typeof actual === "number") return Math.abs(actual - expected);
  if (!actual || typeof actual !== "object") return 0;
  return Object.keys(actual).reduce((most, key) => Math.max(most, furthestApart(actual[key], expected[key])), 0);
}

/** @param {object} report  furthest, blobs: the most there was of it, kept up to date */
function expectSound({ history, photo, clip, env, files, moved }, report, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  const { doc } = history.live;
  const layout = history.layoutOf(doc);
  const seen = seenLeaves(doc, layout);
  if (history.layoutOf(doc) !== layout || !sameOnes(seenLeaves(doc, layout), seen)) fail("read twice, it is another object");
  const { orient } = photoOf(doc).geometry;
  same("an orientation written in two ways", d4FromLegacy(d4ToLegacy(orient)), orient);

  // The boxes are at random, so of a photo at an angle some are not all in it.
  const wrong = validateDoc(doc).filter(({ code }) => code !== "crop-fits");
  same("sound", [...wrong, ...history.problems.filter(({ code }) => code !== "crop-fits")], []);

  // What there is to see, laid out anew and all of it at once: the same in the same order, the
  // numbers but for their last digits. Of what is in a group, as it would be out of it.
  const flat = ungrouped(doc);
  const whole = layOutColoured(flat, env);
  const anew = seenLeaves(flat, whole);
  same("order", idsOf(seen), idsOf(anew));
  const alike = (what, actual, expected) => {
    const far = farApart(actual, expected);
    if (far) fail(`${what}, laid out anew${far}`);
    report.furthest = Math.max(report.furthest, furthestApart(actual, expected));
  };
  seen.forEach((node, i) => alike(node.id, node, anew[i]));
  for (const of of ["texts", "logos", "colors"]) for (const [id, said] of Object.entries(layout[of] ?? {})) alike(`${of} of ${id}`, said, whole[of][id]);
  for (const [id, { quad, matrix }] of Object.entries(layout.boxes)) if (kindOf(doc, id) !== "group") alike(`the box of ${id}`, { quad, matrix }, { quad: whole.boxes[id].quad, matrix: whole.boxes[id].matrix });
  alike("the artboard", [layout.size, layout.pad, layout.photo.box], [whole.size, whole.pad, whole.photo.box]);
  // What is attached to the photo is there by its point of it, worked out beside the layout.
  const ctx = history.contextOf(doc);
  for (const node of seen) if (node.anchor) alikeQuads(quadOfNode(node, ctx), whole.boxes[node.id].quad, node.id, fail);
  // Whose each is, by its node and by its id: the photo's, the user's own or the template's.
  for (const node of seen) {
    const kind = kindOf(doc, node.id);
    if (kind !== (node.element ? "element" : node.place ? "placed" : "attached")) fail(`${node.id} is ${kind}, and seen as ${JSON.stringify(node)}`);
  }

  // An artboard around a camera is around one.
  const frame = frameOf(doc);
  if (frame && boardOf(doc).size.target === frame.id && !frame.params.mockup) fail("an artboard around a camera that is none");
  // A thing behind the subject, hidden or not, has the mask (commands.hasLayerBehind).
  const feather = featherOf(doc);
  const needsMask = attachedOf(doc).some(({ occlusion }) => occlusion?.mask === "depth") || feather !== DEFAULT_FEATHER;
  same("mask", photoOf(doc).masks, needsMask ? [{ id: "depth", kind: "depth", v: 1, feather, model: null }] : []);

  // Every step has the photo there is, and each of the pictures made of it by the name it
  // was given: a name is one file's, whatever was undone since.
  for (const { doc: one } of [history.live, ...history.steps, history.baseline, history.untouched]) {
    const named = [ORIGINAL, ...photoOf(one).sourceVersions.map(({ source }) => source.sid)];
    same("the pictures there are", Object.keys(one.sources), named);
    if (one.sources[ORIGINAL].s1Aspect !== photo.s1.w / photo.s1.h) fail("a step on a photo of another shape");
    for (const sid of named) if (one.sources[sid].path !== files.get(sid)) fail(`${sid} is ${one.sources[sid].path}, not ${files.get(sid)}`);
  }

  if (history.hasCopied !== clip.items.length > 0) fail(`${clip.items.length} copied, and there is ${history.hasCopied ? "something" : "nothing"} to paste`);
  // What a drag took off the photo, and nothing else, is known to be the photo's again.
  for (const { id } of [...attachedOf(doc), ...ownOf(doc)]) if (history.crossings.wasDragged(id) !== moved.fromPhoto.has(id)) fail(`${id} is ${moved.fromPhoto.has(id) ? "not " : ""}known to have been dragged off the photo`);

  // Every key has its pixels, and little is kept that no document or copy has.
  const keys = new Set([history.live, ...history.steps].flatMap(({ doc: one }) => [...blobKeysOf(boardOf(one).children)]));
  if ([...keys].some((key) => !history.blobs.get(key))) fail("pixels that are gone");
  const copiedKeys = [...clip.keys].filter((key) => !keys.has(key));
  if (copiedKeys.some((key) => !history.blobs.get(key))) fail("pixels of a copy that are gone");
  if (history.blobs.size() > keys.size + copiedKeys.length + 1) fail(`${history.blobs.size()} blobs kept of ${keys.size} and ${copiedKeys.length} copied`);
  report.blobs = Math.max(report.blobs, keys.size);
}

// What is hidden of the photo's and on the artboard, by itself or in a group that is, the
// template's instance, and its elements hidden by their changes: id → { where, node } (an
// element's: its change). A group is what it says of itself: what is in it is there too.
function hiddenIn(doc) {
  const of = (where, nodes) => nodes.filter(({ id }) => !isShownIn(doc, id)).map((node) => [node.id, { where, node: isGroup(node) ? { ...node, children: null } : node }]);
  const frame = frameOf(doc);
  const changes = Object.entries(frame?.overrides ?? {}).filter(([, change]) => change.visible === false);
  return new Map([
    ...of("photo", treeOf(photoOf(doc).children)), ...of("board", ownTreeOf(doc)), ...of("frame", frame ? [frame] : []),
    ...changes.map(([key, change]) => [`${frame.id}/${key}`, { where: "element", node: change }]),
  ]);
}

// These, with all that is in the groups of them, and the groups they are in, which go with the
// last of them.
const withTheirs = (ids, doc) => new Set([...ids].flatMap((id) => {
  const { node, groups } = placeIn(doc, id) ?? { groups: [] };
  return [id, ...groups, ...(node && isGroup(node) ? treeOf(node.children).map((own) => own.id) : [])];
}));

// Hidden, a node stays where it is (`same`: and as it is, but for what is `written` of it) but
// where it was named, or, of the template and its elements, where the template was (`frames`: it
// was not, a command of the frame's put another on, took it away or changed its camera).
function expectHidden(hidden, now, { exempt, written, same, frames = true }, fail) {
  const frame = frameOf(now);
  const there = {
    photo: treeOf(photoOf(now).children), board: ownTreeOf(now), frame: frame ? [frame] : [],
    element: Object.entries(frame?.overrides ?? {}).map(([key, change]) => ({ ...change, id: `${frame.id}/${key}` })),
  };
  for (const [id, { where, node }] of hidden) {
    if (exempt.has(id)) continue;
    // The template's id, of it or of one of its elements.
    const of = where === "frame" ? id : where === "element" ? id.slice(0, id.indexOf("/")) : null;
    const isOfNamed = (ids) => [...ids].some((one) => one.startsWith(`${of}/`));
    if (of && (!frames || exempt.has(of) || (where === "frame" && isOfNamed(exempt)))) continue;
    const isWritten = written.has(id) || (where === "frame" && isOfNamed(written));
    // Written, it can go to the other side as any other.
    const found = (isWritten && where !== "frame" && where !== "element" ? [...there.photo, ...there.board] : there[where]).find((other) => other.id === id);
    if (!found) fail(`${id}, hidden, is gone`);
    if (where === "element" ? found.visible !== false : isShownIn(now, id)) fail(`${id}, hidden, is shown`);
    const as = where === "element" ? (({ id: _id, ...change }) => change)(found) : isGroup(found) ? { ...found, children: null } : found;
    if (same && !isWritten && !valueEquals(as, node)) fail(`${id}, hidden, is another: ${difference(as, node)}`);
  }
}

// ── What is in groups, and in which order ────────────────────────────────────

// What takes groups apart or puts things in others.
const MAKES_GROUPS = new Set([...LOSES_HIDDEN, "grouped", "ungrouped", "groupEmpty"]);
const ORDERS = new Set(["orderedNodes", "stepped"]);
const NAMES = new Set(["shown", "locked", "renamed", "staleHidden"]);

// Whatever was done, a group is where it was with what was in it, in its order (`isOrdered`:
// maybe in another), but for what is no more; it goes with the last of that, and one that had
// nothing in it stays. What it says of itself is the panel's to change (`touched`). `made`: the
// ids of the groups that were made, and are new.
function expectGroups(name, was, now, { touched, made, isOrdered }, fail) {
  for (const group of groupsOf(was)) {
    const left = idsOf(group.children).filter((id) => placeIn(now, id));
    const place = placeIn(now, group.id);
    const isDeleted = name === "deletedNodes" && [group.id, ...placeIn(was, group.id).groups].some((id) => touched.has(id));
    if (isDeleted || (group.children.length && !left.length)) {
      if (place) fail(`${group.id} is still there`);
      continue;
    }
    if (!place) fail(`${group.id} is gone, with ${left} there`);
    if (place.parent.id !== placeIn(was, group.id).parent.id) fail(`${group.id} is in ${place.parent.id}`);
    const now_ = idsOf(place.node.children);
    if (!valueEquals(isOrdered ? [...now_].sort() : now_, isOrdered ? [...left].sort() : left)) fail(`${group.id} has ${now_} in it, not ${left}`);
    if (NAMES.has(name) && touched.has(group.id)) continue;
    const found = difference({ ...place.node, children: null }, { ...group, children: null });
    if (found) fail(`${group.id} is another: ${found}`);
  }
  const known = new Set(idsOf(groupsOf(was)));
  for (const { id } of groupsOf(now)) if (!known.has(id) && !made.has(id)) fail(`${id} is new`);
}

// What puts nothing in another place leaves the order on each side, hidden ones, groups and the
// template with it, but for what went across: what is new is over or under them, or both.
function expectOrders(was, now, crossed, fail) {
  for (const parentOf of [photoOf, boardOf]) {
    const [before, after] = [was, now].map((doc) => idsOf(parentOf(doc).children));
    const kept = (order) => order.filter((id) => before.includes(id) && after.includes(id) && !crossed.has(id));
    if (!valueEquals(kept(after), kept(before))) fail(`${kept(before)} are ${kept(after)}`);
  }
}

// A write of nothing is the same document: of each thing there is, hidden or not, all that is
// shown of it, its words, its place among the others, and of the photo and the artboard the same
// in other objects. One gesture that goes nowhere comes to the same document in other objects.
function expectEmptyWrite({ history }, turn, fail) {
  const { doc } = history.live;
  const head = history.steps[history.index].doc;
  const ctx = history.contextOf(doc);
  const nothing = (what, out) => {
    if (out !== doc) fail(`${what} as it is, written, is another document: ${difference(out, doc)}`);
  };
  const { size, fill } = boardOf(doc);
  const { geometry, style, adjustments } = photoOf(doc);
  nothing("the margins", setMargins(doc, { ...size.pad }, head));
  nothing("the ratio", setRatio(doc, structuredClone(size.aspect), head));
  nothing("the background", setFill(doc, structuredClone(fill), head));
  nothing("the photo's style", setPhotoStyle(doc, structuredClone(style), head));
  nothing("the LUT", setLut(doc, structuredClone(lutOf(adjustments)), head));
  nothing("the geometry", setCrop(doc, structuredClone(geometry), { head }));
  nothing("the photo and the artboard", setCrop(doc, structuredClone(geometry), { head, from: doc }));
  nothing("the softness", patchFeather(doc, featherOf(doc)));
  for (const [parentId, ids] of ordersOf(doc)) nothing(`the order in ${parentId}`, orderSiblings(doc, parentId, ids));
  for (const node of [...treeOf(photoOf(doc).children), ...treeOf(boardOf(doc).children)]) {
    nothing(`${node.id}'s name`, renameNode(doc, node.id, node.name));
    if (node.id === photoOf(doc).id) continue;
    nothing(`whether ${node.id} is shown`, setShown(doc, [node.id], node.visible));
    nothing(`whether ${node.id} is locked`, setLocked(doc, [node.id], node.locked));
  }
  for (const node of attachedOf(doc)) nothing(`how deep ${node.id} is`, setOcclusion(doc, node.id, node.occlusion?.z ?? 1));
  const things = drawnIn(doc, ctx.layout).filter((id) => seenNode(doc, id, ctx.layout));
  for (const id of things) {
    // A template's element on the photo is shown with a point of it, which is no look.
    nothing(id, setLook(doc, id, (shown) => (shown.element ? sayable(doc, shown) : { ...shown }), { ctx, head }));
    const { type, text } = seenNode(doc, id, ctx.layout);
    if (type === "text") nothing(`${id}'s words`, setWords(doc, id, text, { ctx, head }));
  }
  if (!things.length) return;
  const id = things[turn % things.length];
  const still = transformed(doc, startGesture(doc, [id], ctx), { [id]: { dx: 0, dy: 0 } }, { judges: "drag" });
  if (!docEquals(still, doc)) fail(`${id}, dragged nowhere, is another: ${difference(still, doc)}`);
}

// The margins of a frame around a camera, from `was` to `now`, by what `name` is.
function expectCameraMargins(name, was, now, fail) {
  const frame = frameOf(was);
  if (!frame?.params.mockup || frameOf(now) !== frame || now.components !== was.components) return;
  const [before, after] = [was, now].map((doc) => doc.artboards[0].size.pad);
  if (PAD_KEPT.has(name) && !valueEquals(after, before)) fail(`other margins over another rendition: ${difference(after, before)}`);
  if (!UNITS_KEPT.has(name)) return;
  const [unitWas, unitNow] = [was, now].map((doc) => unitOf(doc, componentOf(doc), frame.params.mockup));
  for (const edge of ["top", "right", "bottom", "left"]) {
    const [a, b] = [before[edge] / unitWas, after[edge] / unitNow];
    if (Math.abs(a - b) > 1e-9 * Math.max(1, a)) fail(`the ${edge} margin is ${b} of the camera's units, not ${a}`);
  }
}

// ── One long edit ────────────────────────────────────────────────────────────

/** How many operations there are in one. */
export const STEPS = 200;

/** What the edits of a run came to, for a run to see that it did what it is for. `counts`: of
 *  each operation, and of each edit of those that have several ("layers:typed"), how often it was
 *  done, and how often there was another document after it. */
export const newReport = () => ({
  steps: 0, atCap: 0, furthest: 0, blobs: 0, done: new Set(), counts: new Map(), off: 0, on: 0, dragged: 0, new: 0, away: 0, depths: 0, edges: 0, beyond: 0,
  hidden: 0, stale: 0, hiddenWritten: 0, regionsBack: 0, copies: 0, groupedOnPhoto: 0, groupedOnBoard: 0, nested: 0, pasted: 0, home: 0,
});

function counted({ counts }, name, isChanged) {
  const count = counts.get(name) ?? { done: 0, changed: 0 };
  counts.set(name, { done: count.done + 1, changed: count.changed + (isChanged ? 1 : 0) });
}

/** Which operations, and edits of them, never changed anything in a run, of those that are to. Not
 *  one that was done a few times only: most change something once in a while. */
export const idleIn = ({ counts }) => (
  [...counts].filter(([name, { done, changed }]) => done >= 20 && !changed && !CHANGES_NOTHING.has(name)).map(([name]) => name)
);

// What goes back and forth in the steps, sets the slices, or makes the steps anew: the
// slices after it are none of the rule's.
const SLICES_FREE = new Set([...LOSES_HIDDEN, ...SLICE_OPS, "carried", "carriedInARun", "rendition"]);

/**
 * The 0.5% rule worked out beside the history (slices.keepSlices). What sets no slices
 * leaves the very slices there were, or, in the one step it makes, those the rule gives of
 * the step before and the document as it was made (with the slices there were).
 * @param {object} before  doc: the live document before it; head, index, length: the steps'
 */
function expectSlices(name, before, { history }, report, fail) {
  if (SLICES_FREE.has(name)) return;
  const [was, now] = [before.doc, history.live.doc].map((one) => boardOf(one).slices);
  const head = history.steps[history.index].doc;
  if (head === before.head && history.index === before.index && history.steps.length === before.length) {
    if (now !== was) fail("the slices are others, with no step made");
    return;
  }
  const pushedOnce = (history.index === before.index + 1 && history.steps[before.index].doc === before.head)
    || (history.index === before.index && history.steps.length === before.length && history.steps[history.index - 1]?.doc === before.head);
  if (!pushedOnce) return;
  // Of the step made (what is live may have been changed after it, the slices not).
  const made = boardOf(head).slices;
  const expected = boardOf(keepSlices(before.head, patchBoard(head, { slices: was }), history.layoutOf)).slices;
  if (expected === was ? made !== was : !valueEquals(made, expected)) fail(`the slices ${JSON.stringify(made)}, by the rule ${JSON.stringify(expected)}`);
  if (now !== made) fail("the slices live are not the step's");
  if (expected !== was) report.regionsBack += 1;
}

/**
 * @param {{ groups: boolean, pictures: boolean }} options  whether some of the operations make
 *   groups, on the photo and on the artboard (`ofGroups`), and whether some draw the photo
 *   from pictures made of it (`ofPictures`). Without, an edit has none, and is the same one
 *   of the same seed whatever those are
 * @returns {object} its sides (operations), the names of all operations as `ops`, and `fail`
 */
export function runEdit(seed, report, { groups = false, pictures = false } = {}) {
  const chance = randomFrom(seed);
  const view = { zoom: 1 };
  const env = newEnv();
  const history = createEditHistory({ get: () => ({ ...view }), set: (next) => Object.assign(view, next) }, { env: () => env });
  // The ids of what a drag took off the photo since it was opened, how often a drag of the
  // ones for it was sure to take something off or onto the photo, and how often of these
  // something that was never on it (`new`), how often there and back was on the artboard on the
  // way, how often a depth was looked at on the way back, how often one half past a margin's far
  // edge went, and how often one that may go was dragged all past the artboard's edge and stayed
  // whose it was.
  // `stale`: how often one was hidden after a tool read it, and `hiddenWritten` how often that
  // then wrote it. `copies`: how many were pasted. `groupedOnPhoto` …: how many groups were made
  // there, with one in them, and pasted.
  // `home`: how often the photo was drawn from another picture and again from its own.
  const moved = {
    fromPhoto: new Set(), dragged: 0, new: 0, away: 0, depths: 0, edges: 0, beyond: 0, stale: 0, hiddenWritten: 0, copies: 0,
    groupedOnPhoto: 0, groupedOnBoard: 0, nested: 0, pasted: 0, home: 0,
  };
  // Of the last operation: `touched`, the ids it takes away, shows, hides or names; `written`,
  // those it writes fields of; `crossed`, those that went between the photo and the artboard;
  // `ordered`, whether it put one in another place among the others; `edit`, which of its edits
  // it was. `groups`: the ids of all the groups that were made.
  // `detachedIds`: how many ids detached elements have been given.
  const sides = {
    history, view, photo: { s1: S1 }, clip: { items: [], trees: [], keys: new Set() }, files: new Map(), env, moved, report,
    touched: new Set(), written: new Set(), crossed: new Set(), ordered: false, edit: null, groups: new Set(), detachedIds: 0,
  };
  const trail = [];
  const fail = (what) => { throw new Error(`seed ${seed}, step ${trail.length}, ${trail.slice(-6).join(" > ")}: ${what}`); };
  const { usual, unusual, rare, ofGroups, ofPictures } = operations(chance, sides, (before, going) => {
    const { doc } = history.live;
    expectMoves(before, doc, going, sides, fail);
    if (going) expectPlaced(before, doc, going, sides, fail);
  });
  const ops = { ...usual, ...unusual, ...rare, ...(groups ? ofGroups : null), ...(pictures ? ofPictures : null) };
  const often = [
    ...Object.keys(usual), ...Array(6).fill("layers"), ...Array(3).fill("coalesced"), "undo", ...Object.keys(unusual),
    "remember", "dragOut", "dragOut", "dragIn", "outThenIn", "outAndBack", "template", "sliceDragged",
    ...(groups ? [...Object.keys(ofGroups), ...Array(4).fill("grouped")] : []),
    ...(pictures ? [...Object.keys(ofPictures), "tookPicture", "pictureAndBack", ...Array(2).fill("usedPicture")] : []),
  ];
  const seen = () => seenLeaves(history.live.doc, history.layoutOf(history.live.doc));

  rare.open();
  for (let i = 0; i < STEPS; i += 1) {
    const name = chance.random() < 0.03 ? chance.pick(Object.keys(rare)) : chance.pick(often);
    trail.push(name);
    const { index, steps, live: { doc } } = history;
    const were = seen();
    const settled = docEquals(doc, steps[index].doc);
    const before = { doc, head: steps[index].doc, index, length: steps.length };
    deepFreeze(doc);
    Object.assign(sides, { touched: new Set(), written: new Set(), crossed: new Set(), ordered: false, edit: null });
    const hidden = hiddenIn(doc);
    ops[name]();
    const now = history.live.doc;
    const { touched, written, crossed } = sides;
    const isOrdered = ORDERS.has(name) || sides.ordered;
    expectSound(sides, report, fail);
    expectSlices(name, before, sides, report, fail);
    if (!LOSES_HIDDEN.has(name)) {
      const exempt = withTheirs(touched, doc);
      expectHidden(hidden, now, { exempt, written, same: !ALTERS_HIDDEN.has(name), frames: !CHANGES_FRAME.has(name) }, fail);
    }
    if (hidden.size && !LOSES_HIDDEN.has(name)) report.hidden += 1;
    if (!MAKES_GROUPS.has(name)) {
      expectGroups(name, doc, now, { touched, made: sides.groups, isOrdered }, fail);
      if (!isOrdered) expectOrders(doc, now, crossed, fail);
    }
    expectEmptyWrite(sides, i, fail);
    expectCameraMargins(name, doc, now, fail);
    expectParents(name, doc, now, crossed, fail);
    // The very ones that were live, or those of the step, where they are the same: an undo on the
    // way gives those.
    const isLeft = (of) => {
      const [is, was, heads] = [now, doc, before.head].map(of);
      return sameOnes(is, was) || (sameOnes(is, heads) && valueEquals(is, was));
    };
    if (SAME_OWN.has(name) && !isLeft(ownOf)) fail("one's own on the artboard are other nodes");
    if (SAME_CHANGES.has(name) && frameOf(doc) && frameOf(now) && !isLeft((one) => [frameOf(one)?.overrides])) fail("the changes of the template are others");
    if (SAME_NODES.has(name) && !isLeft((one) => [photoOf(one).children])) fail("what is attached are other nodes");
    if (SAME_SEEN.has(name)) {
      const are = seen();
      if (boardOf(doc).children.length === 1 && !sameOnes(are, were)) fail("what there is to see are other nodes");
      // On the artboard they can be of another colour or in another place. One that is not is the
      // same object (seenNodes.kept).
      const other = were.find((node) => are.some((one) => one.id === node.id && one !== node && valueEquals(one, node)));
      if (other) fail(`${other.id}, seen as it was, is another object`);
    }
    if (SAME_STATE.has(name) && !sameEditState(now, doc)) fail("the photo or the artboard is another object");
    if (NO_STEP.has(name) && settled && (history.index !== index || history.steps.length !== steps.length)) fail(`a step of nothing: ${difference(now, doc)}`);
    report.steps += 1;
    if (history.steps.length === 80) report.atCap += 1;
    report.done.add(name);
    const isChanged = !docEquals(now, doc);
    counted(report, name, isChanged);
    if (sides.edit) counted(report, `${name}:${sides.edit}`, isChanged);
  }
  for (const what of Object.keys(moved)) if (what !== "fromPhoto") report[what] += moved[what];
  return { ...sides, ops: Object.keys(ops), fail };
}
