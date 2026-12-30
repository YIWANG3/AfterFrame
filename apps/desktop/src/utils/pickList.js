// A client's list of picks in the search box: which of its names found what,
// as the search (search_names.py) looked them up.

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

// Names as a list in the box. What is more than a number or a file's name
// needs its marks, or it would be read as several.
export const listText = (names) => names.map((name) => (/^(?=\w*\d)\w{3,}(?:\.\w{2,5})?$/.test(name) ? name : `"${name}"`)).join(", ");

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
