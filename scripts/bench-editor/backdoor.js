// The edit's layers through the test back door (editorTestApi.js), of whichever build is
// measured. The scripts have them as the document's nodes; a build whose back door has no
// putLayers has the layers from before the document ("v1"), and what those are called is known
// here alone.

const api = (window, name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = (window) => api(window, "getState");

// The kinds of a node, and of a v1 layer.
const V1_TYPES = { text: "text", image: "sticker", shape: "overlay" };
const typeOfV1 = (type) => Object.keys(V1_TYPES).find((name) => V1_TYPES[name] === type);

// A node as putLayers takes it, as a v1 layer: the same numbers, on a photo that is not turned
// and so its own width (the bench's are all of that kind). A wash is nowhere: it covers the photo.
function v1Of({ type, anchor, occlusion = 1, src, natural, ...rest }) {
  return {
    ...rest,
    type: V1_TYPES[type],
    ...(anchor && { x: anchor.u, y: anchor.v, zPosition: occlusion }),
    ...(type === "image" && { stickerPath: src, naturalWidth: natural.w, naturalHeight: natural.h }),
  };
}

/** What is drawn of the layers, the lowest first: { id, type, text, kind … }, `kind` "element"
 *  for a template's and "attached" for one on the photo (the bench puts none on the artboard). */
const leavesOf = ({ leaves, layers }) => leaves
  ?? layers.map((layer) => ({ ...layer, type: typeOfV1(layer.type), kind: layer.fromPreset ? "element" : "attached" }));

/** Where the middle of a layer is, { x, y } in fractions of what is shown. */
const middleIn = ({ displayLayers }, id) => {
  const { x, y } = displayLayers.find((layer) => layer.id === id);
  return { x, y };
};

/** { angle, turns, pad }: the photo's angle and quarter turns, and the artboard's margins. */
const geometryOf = ({ photo, board, freeAngle, quarterTurns, canvasPad }) => (photo
  ? { angle: photo.geometry.angle, turns: photo.geometry.orient.q, pad: board.size.pad }
  : { angle: freeAngle, turns: quarterTurns, pad: canvasPad });

/** The user's own layers are these nodes, all on the photo; a template's elements stay. */
async function putLayers(window, nodes) {
  if (await window.evaluate(() => typeof window.__afterframeTest.putLayers === "function")) return api(window, "putLayers", nodes);
  const elements = (await state(window)).layers.filter(({ fromPreset }) => fromPreset);
  return api(window, "setTestLayers", [...elements, ...nodes.map(v1Of)]);
}

/** Until there are `count` layers. */
const untilLayers = (window, count) => window.waitForFunction((n) => {
  const { leaves, layers } = window.__afterframeTest.getState();
  return (leaves ?? layers).length === n;
}, count);

module.exports = { api, state, leavesOf, middleIn, geometryOf, putLayers, untilLayers };
