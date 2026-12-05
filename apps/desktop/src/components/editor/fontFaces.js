// Whether the font a text is measured in has loaded (doc/measure.js keeps a width that
// was measured in it when other fonts load). Until the page's face has loaded, the DOM
// draws the text in another font, and its width is another's.
//
// The page's faces are looked at as the browser picks one (CSS Fonts 4, font matching:
// the style, then the weight, then the faces whose unicode-range has the text's letters).
// Not document.fonts.check(): where a font of the same name is installed on the computer,
// it says yes while the page's own face has not loaded (Outfit, Chromium 150).

const unquoted = (name) => String(name ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").toLowerCase();

const styleOf = (style) => {
  const kind = String(style || "normal").trim();
  return kind.startsWith("oblique") ? "oblique" : kind === "italic" ? "italic" : "normal";
};

const NAMED_WEIGHTS = { normal: 400, bold: 700 };
// A face's weight, as [from, to]: one weight, or the range of a variable font.
function weightOf(weight) {
  const [from, to = from] = String(weight ?? "400").trim().split(/\s+/).map((w) => NAMED_WEIGHTS[w] ?? Number(w));
  return Number.isFinite(from) && Number.isFinite(to) ? [from, to] : [400, 400];
}

// What a face's unicode-range is, as [from, to] code points ("U+0-FF, U+131, U+4??").
const RANGES = new Map();
function rangesOf(range) {
  const key = range || "U+0-10FFFF";
  let ranges = RANGES.get(key);
  if (!ranges) {
    ranges = key.split(",").map((part) => {
      const [from, to = from] = part.trim().replace(/^u\+/i, "").split("-");
      return [parseInt(from.replace(/\?/g, "0"), 16), parseInt(to.replace(/\?/g, "f"), 16)];
    }).filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to));
    RANGES.set(key, ranges);
  }
  return ranges;
}
const covers = (face, code) => rangesOf(face.unicodeRange).some(([from, to]) => from <= code && code <= to);

// Of faces of one family and style, those of the weight the browser picks for `wanted`.
function ofWeight(faces, wanted) {
  const weighed = faces.map((face) => [face, weightOf(face.weight)]);
  const within = weighed.filter(([, [from, to]]) => from <= wanted && wanted <= to);
  if (within.length) return within.map(([face]) => face);
  const above = weighed.filter(([, [from]]) => from > wanted);
  const below = weighed.filter(([, [, to]]) => to < wanted);
  const nearestAbove = (list) => {
    const least = Math.min(...list.map(([, [from]]) => from));
    return list.filter(([, [from]]) => from === least);
  };
  const nearestBelow = (list) => {
    const most = Math.max(...list.map(([, [, to]]) => to));
    return list.filter(([, [, to]]) => to === most);
  };
  let picked;
  if (wanted >= 400 && wanted <= 500) {
    const upTo500 = above.filter(([, [from]]) => from <= 500);
    picked = upTo500.length ? nearestAbove(upTo500) : below.length ? nearestBelow(below) : nearestAbove(above);
  } else if (wanted < 400) {
    picked = below.length ? nearestBelow(below) : nearestAbove(above);
  } else {
    picked = above.length ? nearestAbove(above) : nearestBelow(below);
  }
  return picked.map(([face]) => face);
}

/**
 * Whether the faces `text` is drawn in, of those given, have loaded.
 * @param {Iterable<object>} faces  as FontFace has them: { family, style, weight,
 *   unicodeRange, status }
 * @param {string} text
 * @param {object} font  { weight, italic, family }, as measureTextWidthDOM takes it
 * @returns {boolean} true also where none of them is the family's (a font of the
 *   computer's, there from the start), and for letters none of the family's faces has
 *   (drawn in the computer's)
 */
export function loadedIn(faces, text, { weight = 400, italic = false, family } = {}) {
  const name = unquoted(family);
  const own = [...faces].filter((face) => unquoted(face.family) === name);
  if (!own.length) return true;
  const order = italic ? ["italic", "oblique", "normal"] : ["normal", "oblique", "italic"];
  const styled = order.map((kind) => own.filter((face) => styleOf(face.style) === kind)).find((group) => group.length);
  const drawn = ofWeight(styled, Number(weight) || 400);
  const codes = Array.from(text || " ", (letter) => letter.codePointAt(0));
  return drawn.every((face) => face.status === "loaded" || !codes.some((code) => covers(face, code)));
}

/**
 * Whether the page's font `text` is measured in (textState.measureTextWidthDOM) has
 * loaded. False where the page cannot tell.
 */
export function fontLoaded(text, font) {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.forEach) return false;
  const faces = [];
  fonts.forEach((face) => faces.push(face));
  return loadedIn(faces, text, font);
}
