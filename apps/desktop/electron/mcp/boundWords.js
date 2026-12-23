// The words of a text that says what the photo's data does (the camera, the lens, the date):
// it is drawn of its binding, and the `text` beside that is what it said when it was saved.
// An agent that changes the words changes `text`. As in the editor, words that were typed are
// the text's own and bound to nothing any more (doc/boardLayers.js wordsOf); for that to be
// told, a recipe is given out with what the words were in the binding (`resolved`). A text
// the user made has it there already; an element of a frame made a layer of its own, and a
// layer of a template of the user's (`tokenSource`), do not.

const { USER_FRAME_FORMAT } = require("../../shared/editDocument.mjs");

const isObject = (value) => value !== null && typeof value === "object";

// The document with each text through `change(holder, key)`, `key` where its binding is. The
// same document where nothing is another.
function withTexts(doc, change) {
  const list = (items, each) => {
    if (!Array.isArray(items)) return items;
    const next = items.map((item) => (isObject(item) ? each(item) : item));
    return next.some((item, i) => item !== items[i]) ? next : items;
  };
  const member = (holder, key, value) => (value === holder[key] ? holder : { ...holder, [key]: value });
  const ofNode = (node) => member(node.type === "text" && isObject(node.bind) ? change(node, "bind") : node, "children", list(node.children, ofNode));
  const ofSaved = (layer) => (isObject(layer.tokenSource) ? change(layer, "tokenSource") : layer);
  const ofComponent = (component) => (component?.format === USER_FRAME_FORMAT && isObject(component.def)
    ? member(component, "def", member(component.def, "layers", list(component.def.layers, ofSaved))) : component);
  const components = Object.entries(doc.components ?? {}).map(([id, component]) => [id, ofComponent(component)]);
  const next = member(doc, "artboards", list(doc.artboards, (board) => member(board, "children", list(board.children, ofNode))));
  return components.some(([id, component]) => component !== doc.components[id]) ? { ...next, components: Object.fromEntries(components) } : next;
}

/** A stored document with what each bound text said in its binding. */
const withKnownWords = (doc) => withTexts(doc, (holder, key) => (typeof holder[key].resolved === "string" || typeof holder.text !== "string" ? holder
  : { ...holder, [key]: { ...holder[key], resolved: holder.text } }));

/** A document an agent gives, its texts whose words are others than their binding's own
 *  bound to nothing. A template's layer is as the app has it again. */
const withTypedWords = (doc) => withTexts(doc, (holder, key) => {
  const { resolved, ...binding } = holder[key];
  if (typeof resolved !== "string") return holder;
  if (typeof holder.text === "string" && holder.text !== resolved) return { ...holder, [key]: null };
  return key === "bind" ? holder : { ...holder, [key]: binding };
});

module.exports = { withKnownWords, withTypedWords };
