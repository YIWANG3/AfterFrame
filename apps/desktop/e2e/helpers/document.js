// The edit's document as the specs read and write it through the back door
// (src/components/editor/editorTestApi.js): what is where in it, what is drawn of it
// (getState's `leaves`), and changes of it that are rendered when they return.

// ── Reading ──────────────────────────────────────────────────────────────────

const boardIn = (doc) => doc.artboards[0];

/** The photo's node, with what is attached to it. */
const photoIn = (doc) => boardIn(doc).children.find((node) => node.id === boardIn(doc).driver);

/** The node of this id, wherever it is, in a group too, or the artboard; null for none. An
 *  element of a template is none: it is in the template's instance. */
function nodeIn(doc, id) {
  const within = (nodes) => {
    for (const node of nodes) {
      const found = node.id === id ? node : within(node.children ?? []);
      if (found) return found;
    }
    return null;
  };
  return within([boardIn(doc)]);
}

/** What is drawn of this id, as getState's `leaves` have it; undefined for what is not drawn. */
const leafOf = (state, id) => state.leaves.find((leaf) => leaf.id === id);

/** Whether a leaf of getState is on the artboard, or a template's: not attached to the photo. */
const ofFrame = (leaf) => leaf.kind !== "attached";

/** Whether a leaf is the logo of the photo's camera; or one of the user's own. */
const isCameraLogo = ({ source }) => source?.kind === "brand-logo";
const isPersonalLogo = ({ source }) => source?.kind === "personal-logo";

/** A leaf as the document says it, without its `box`: that is where the layout puts it, which
 *  goes by the photo, the margins and what else is in the template too. */
const unplaced = ({ box: _box, ...leaf }) => leaf;

/** All of the leaves, to hold two states to each other where the same is to be in both: whole,
 *  but the user's own without their `box`. That goes by how wide a text's words are, which are
 *  another font's until its own has loaded; where they are, their anchor or place says. (A
 *  template is put on once its fonts are there.) */
const comparable = ({ leaves }) => leaves.map((leaf) => (leaf.kind === "element" ? leaf : unplaced(leaf)));

/** The camera the photo is shown in, and how; null without one, and while the frame is hidden. */
const mockupOf = ({ frame }) => (frame?.visible ? frame.params.mockup ?? null : null);

/** Where the middle of what this id names is, { x, y } in fractions of the photo as the crop has
 *  it, past 0 and 1 in its margins, to half a px of the stage, whose photo is drawn on whole
 *  ones; null for what is not drawn, and for a wash. */
function onPhoto(state, id) {
  const { displayLayers, outputRect: output, outputContentRect: photo } = state;
  const at = displayLayers.find((layer) => layer.id === id);
  if (at?.x === undefined) return null;
  return {
    x: (output.x + at.x * output.width - photo.x) / photo.width,
    y: (output.y + at.y * output.height - photo.y) / photo.height,
  };
}

/** The same, exact: as it is laid out now, not as the stage draws it. Of what is on the artboard
 *  alone; null for what is not. */
async function laidOnPhoto(window, id) {
  const { photo, boxes: { [id]: box } } = await window.evaluate(() => window.__afterframeTest.getLayout());
  return box ? { x: (box.x + box.w / 2 - photo.x) / photo.w, y: (box.y + box.h / 2 - photo.y) / photo.h } : null;
}

/** onPhoto's other way: `at` of a node on the artboard whose middle is to be there, at [u, v] in
 *  fractions of the photo as the crop has it, past 0 and 1 in its margins. Exact: as it is laid
 *  out, not as the stage draws it. */
async function atPhoto(window, u, v) {
  const { size, photo } = await window.evaluate(() => window.__afterframeTest.getLayout());
  return [(photo.x + u * photo.w) / size.w, (photo.y + v * photo.h) / size.h];
}

// ── Writing ──────────────────────────────────────────────────────────────────
// Each is done, and rendered, when it returns. What a spec needs before the render, or in
// one turn with something else, it calls on the page's own back door.

const rendered = (window, method, ...args) => window.evaluate(async ([name, given]) => {
  const api = window.__afterframeTest;
  const result = await api[name](...given);
  await api.waitForRender();
  return result;
}, [method, args]);

/** The document changed by `change(board, photo, doc)`, in place, as one step. */
async function layOut(window, change) {
  const doc = await window.evaluate(() => window.__afterframeTest.getDocument());
  change(boardIn(doc), photoIn(doc), doc);
  await window.evaluate((next) => window.__afterframeTest.loadDocument(next), doc);
}

/** What the user has on the photo and on the artboard is these nodes, on each side in this
 *  order; with `add`, with what there is. → whether it was a step. */
const putLayers = (window, nodes, options) => rendered(window, "putLayers", nodes, options);

/** One of the document's commands by its name (the back door's `command`). → whether it was a
 *  step. */
const command = (window, name, ...args) => rendered(window, "command", name, ...args);

/** Nothing drawn but the photo: the user's own is taken away, and of a template every element,
 *  which stays there without them. */
async function clearLayers(window) {
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  const ids = await window.evaluate(() => window.__afterframeTest.getState().leaves.map(({ id }) => id));
  return command(window, "deleteNodes", ids);
}

const selectLayers = (window, ids) => rendered(window, "selectLayers", ids);

const addTextLayer = (window, text) => rendered(window, "addTextLayer", text);

module.exports = {
  boardIn, photoIn, nodeIn, leafOf, ofFrame, isCameraLogo, isPersonalLogo, unplaced, comparable, mockupOf, onPhoto,
  laidOnPhoto, atPhoto,
  layOut, putLayers, command, clearLayers, selectLayers, addTextLayer,
};
