// A client's list of picks, as it arrives in a chat: numbers or file names
// with whatever sits between them.
//
//   1723 1746 1754
//   1723，1746、1754
//   1723 | 1746 | 1754
//   这几张：B0001723.3FR 1746 还有1754 谢谢~
//
// There is no telling which separator a client will use, so none is looked
// for. What can be part of a camera's file name (ASCII letters, digits, the
// underscore) is kept, everything else separates, and of the pieces only
// those holding a digit are keywords: "这几张", "谢谢" and "IMG" alone name no
// photo. Each keyword is then looked up as part of a file name (the sidecar's
// find-by-keywords).

// A keyword shorter than this names nothing: "12" out of "共 12 张", the
// "14" and "32" of a pasted timestamp.
export const MIN_KEYWORD_LENGTH = 3;
// More than a client picks; a paste of something else stops here.
export const MAX_KEYWORDS = 500;

// ".3FR", ".jpeg", ".CR3" after a name: 2 to 5 letters and digits with a
// letter among them. "1723.1746" keeps both numbers: that dot separates.
const EXTENSION = /(?<=[A-Za-z0-9_])\.(?=[A-Za-z0-9]{0,4}[A-Za-z])[A-Za-z0-9]{2,5}(?![A-Za-z0-9_])/g;
const NAME_PIECES = /[A-Za-z0-9_]+/g;

export function parsePickList(text) {
  // NFKC: full-width digits and letters (１７２３, typed with a Chinese IME).
  const plain = String(text || "").normalize("NFKC").replace(EXTENSION, " ");
  const keywords = [];
  const seen = new Set();
  for (const piece of plain.match(NAME_PIECES) || []) {
    const keyword = piece.replace(/^_+|_+$/g, "");
    if (keyword.length < MIN_KEYWORD_LENGTH || !/\d/.test(keyword)) continue;
    const folded = keyword.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    keywords.push(keyword);
    if (keywords.length >= MAX_KEYWORDS) break;
  }
  return keywords;
}

// Is this text a list of photos, rather than words to search for? The search
// box asks as the user types, so it must not take "Canon R5M2 2025", a
// "100-400mm", "100%" or "the summers of 2024 and 2025" for one. Two numbers of three
// digits or more make a list. A year counts only among numbers and nothing
// else ("1723 2024"), the name of a camera never.
const YEAR = /^(?:19|20)\d\d$/;
// One file, whatever numbers are in it (tests/disk_names.json has what the
// search takes for one): D:\DCIM\100CANON\IMG_1234.JPG, /My Photos/100/1.jpg.
// Several are a list.
const ON_DISK = /(?<![^\s,，、;；"“])(?:\/\/?[^/\s][^/]*\/|[a-z]:[\\/]|\\\\)/gi;
// IMG_1234-5678.jpg, and any name between quotation marks.
const ONE_FILE = /^(?:[^\s,，、;；|/\\"“”]+|"[^"]+|“[^”]+)\.(?=[a-z0-9]*[a-z])[a-z0-9]{2,5}["”]?$/i;
const NOT_A_NAME = /(?<![\w-])[1-9]\d{1,2}\s?-\s?[1-9]\d{2}(?:mm)?(?![\w-])|\d+\s?%/gi;

export function looksLikePickList(text) {
  const whole = String(text || "").trim();
  const paths = [...whole.matchAll(ON_DISK)];
  if ((paths.length === 1 && paths[0].index <= 1) || ONE_FILE.test(whole)) return false;
  const plain = String(text || "").normalize("NFKC").replace(EXTENSION, " ").replace(NOT_A_NAME, " ");
  const keywords = parsePickList(plain);
  const years = keywords.filter((keyword) => YEAR.test(keyword)).length;
  const numbers = keywords.filter((keyword) => /\d{3}/.test(keyword)).length - years;
  if (numbers >= 2) return true;
  if (keywords.length < (numbers ? 2 : 3) || numbers + years < keywords.length) return false;
  return !/\p{L}/u.test(keywords.reduce((rest, keyword) => rest.replaceAll(keyword, " "), plain));
}

// Line breaks and tabs, which a one-line box would drop, as separators.
export const onOneLine = (text) => String(text || "").trim().replace(/[ \u3000]*[\r\n\t]+[ \u3000]*/g, ", ");

// What the lookup says about one keyword:
//   "none"   no photo holds it (a typo, most often)
//   "broad"  more photos than a pick names; the keyword is left out
//   "many"   several photos: all of them go in, and the count says so
//   "one"    the photo
export function pickStatus(entry, limit) {
  const count = entry?.count || 0;
  if (!count) return "none";
  if (count > limit) return "broad";
  return count > 1 ? "many" : "one";
}

// What the grid is narrowed to: the keywords that name photos. When none does,
// all of them, which shows nothing, rather than none, which would show all.
export function listedNames(entries, limit) {
  const all = (entries || []).map((entry) => entry.keyword);
  const named = (entries || []).filter((entry) => ["one", "many"].includes(pickStatus(entry, limit))).map((entry) => entry.keyword);
  return named.length ? named : all;
}

// The photos a lookup found, each once, in the list's order, without the
// keywords that found nothing or too much.
export function pickedAssetIds(entries, limit) {
  const ids = [];
  const seen = new Set();
  for (const entry of entries || []) {
    const status = pickStatus(entry, limit);
    if (status === "none" || status === "broad") continue;
    for (const match of entry.matches || []) {
      if (seen.has(match.asset_id)) continue;
      seen.add(match.asset_id);
      ids.push(match.asset_id);
    }
  }
  return ids;
}
