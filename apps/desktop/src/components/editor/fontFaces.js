// Whether the font a text is measured in has loaded (doc/measure.js keeps a width that
// was measured in it when other fonts load). Until the page's face has loaded, the DOM
// draws the text in another font, and its width is another's.
//
// The page's faces are looked at as the browser picks one (CSS Fonts 4, font matching:
// the style, then the weight). Of the faces of that weight, a letter is drawn in the last
// one defined whose unicode-range has it: one defined before it that has it too is never
// loaded for it (Google's Noto Sans SC slices all have the ASCII letters, the latin and
// latin-ext faces of fonts.css share a few). That takes a face to have the letters its
// range says.
// Not document.fonts.check(): where a font of the same name is installed on the computer,
// it says yes while the page's own face has not loaded (Outfit, Chromium 150).

const unquoted = (name) => String(name ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").toLowerCase();

const styleOf = (style) => {
  const kind = String(style || "normal").trim();
  return kind.startsWith("oblique") ? "oblique" : kind === "italic" ? "italic" : "normal";
};

const NAMED_WEIGHTS = new Map([["normal", 400], ["bold", 700]]);
const named = (weight) => NAMED_WEIGHTS.get(String(weight).trim().toLowerCase());
// A face's weight, as [from, to]: one weight, or the range of a variable font.
function weightOf(weight) {
  const [from, to = from] = String(weight ?? "400").trim().split(/\s+/).map((w) => named(w) ?? Number(w));
  return Number.isFinite(from) && Number.isFinite(to) ? [from, to] : [400, 400];
}

// What a face's unicode-range is, as [from, to] code points ("U+0-FF, U+131, U+4??"),
// in order and joined where they touch.
function rangesOf(range) {
  const ranges = (range || "U+0-10FFFF").split(",").map((part) => {
    const [from, to = from] = part.trim().replace(/^u\+/i, "").split("-");
    return [parseInt(from.replace(/\?/g, "0"), 16), parseInt(to.replace(/\?/g, "f"), 16)];
  }).filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to)).sort((a, b) => a[0] - b[0]);
  const joined = [];
  for (const [from, to] of ranges) {
    const last = joined.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

// What a face is, read once: a FontFace writes its unicode-range out again on every read
// (about 6 µs in Chromium), and Noto Sans SC has 101 faces of each weight, most of which
// no text has letters of. Its unicode-range is read only once a letter is looked for in
// it, so a text in another family or weight reads none of those. Its status is read each
// time.
const DESCRIBED = new WeakMap();
function describe(face) {
  let about = DESCRIBED.get(face);
  if (!about) {
    about = { family: unquoted(face.family), style: styleOf(face.style), weight: weightOf(face.weight), ranges: null };
    DESCRIBED.set(face, about);
  }
  return about;
}

function covers(face, code) {
  const about = describe(face);
  const ranges = (about.ranges ??= rangesOf(face.unicodeRange));
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (code < ranges[mid][0]) hi = mid - 1;
    else if (code > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

// Of faces of one family and style, those of the weight the browser picks for `wanted`.
function ofWeight(faces, wanted) {
  const weighed = faces.map((face) => [face, describe(face).weight]);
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
 * @param {Iterable<object>} faces  as FontFace has them, in the order they were defined
 *   (document.fonts'): { family, style, weight, unicodeRange, status }
 * @param {string} text
 * @param {object} font  { weight, italic, family }, as measureTextWidthDOM takes it (a
 *   weight may be "normal" or "bold", as CSS has them)
 * @returns {boolean} true also where none of them is the family's (a font of the
 *   computer's, there from the start), and for letters none of the family's faces has
 *   (drawn in the computer's)
 */
export function loadedIn(faces, text, { weight = 400, italic = false, family } = {}) {
  const name = unquoted(family);
  const own = [...faces].filter((face) => describe(face).family === name);
  if (!own.length) return true;
  const order = italic ? ["italic", "oblique", "normal"] : ["normal", "oblique", "italic"];
  const styled = order.map((kind) => own.filter((face) => describe(face).style === kind)).find((group) => group.length);
  const drawn = ofWeight(styled, named(weight) ?? (Number(weight) || 400));
  for (const code of new Set(Array.from(text || " ", (letter) => letter.codePointAt(0)))) {
    const face = drawn.findLast((one) => covers(one, code));
    if (face && face.status !== "loaded") return false;
  }
  return true;
}

// What was found loaded is kept (R5's C7f). Walking the page's faces (459 in the app:
// Noto Sans SC's 404 slices, fonts.css's 49, Outfit's 6) took about 0.5 ms a key of
// typing, the stage and the layout asking four times a key (R5's C7e). A face that has
// loaded stays loaded, so a letter found loaded in a family, weight and style is so again
// while the page has the same faces, and it has them while it has as many and still has
// the first of them. The page's faces come from its stylesheets (the app adds none from
// script; the one bundled code that would is maplibre-gl's, for a map style's font-faces,
// which PhotoMap's style has none of: a style with some would add faces from script, and a
// swap of as many that kept the first face would go unseen here), and Chromium makes all
// of them anew, not loaded, when a sheet with faces
// changes or goes, or is added before another (a dev server's update of index.css,
// Tailwind's part of it too); a sheet added after the others only adds its own (Chromium
// 150). The set's events come too late to tell: none comes when a sheet changes, and the
// first comes a task after a text drawn in a new face has begun to load it. What has not
// loaded is looked for each time, as before. A set that cannot say how many faces it has
// or whether it has one (a test's) is walked each time.
const FOUND = new WeakMap(); // FontFaceSet → { size, first, letters: Map key → Set of code points }
const keeps = (fonts) => typeof fonts.size === "number" && typeof fonts.has === "function";

// What is kept of `fonts`, while it has the faces it was found in.
function keptOf(fonts) {
  const kept = keeps(fonts) ? FOUND.get(fonts) : null;
  if (!kept) return null;
  if (fonts.size === kept.size && (kept.size === 0 || fonts.has(kept.first))) return kept;
  FOUND.delete(fonts);
  return null;
}

const keyOf = ({ weight = 400, italic = false, family } = {}) => `${unquoted(family)}|${weight}|${italic ? 1 : 0}`;

// A text's letters as loadedIn reads them (Array.from), with no array made of a string's.
const lettersOf = (text) => (typeof text === "string" ? text || " " : Array.from(text || " "));

function allIn(found, text) {
  for (const letter of lettersOf(text)) if (!found.has(letter.codePointAt(0))) return false;
  return true;
}

/**
 * Whether the page's font `text` is measured in (textState.measureTextWidthDOM) has
 * loaded. False where the page cannot tell.
 */
export function fontLoaded(text, font) {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.forEach) return false;
  const key = keyOf(font);
  let kept = keptOf(fonts);
  const letters = kept?.letters.get(key);
  if (letters && allIn(letters, text)) return true;
  const faces = [];
  fonts.forEach((face) => faces.push(face));
  if (!loadedIn(faces, text, font)) return false;
  if (!keeps(fonts)) return true;
  if (!kept) {
    kept = { size: faces.length, first: faces[0], letters: new Map() };
    FOUND.set(fonts, kept);
  }
  const found = letters ?? new Set();
  for (const letter of lettersOf(text)) found.add(letter.codePointAt(0));
  kept.letters.set(key, found);
  return true;
}
