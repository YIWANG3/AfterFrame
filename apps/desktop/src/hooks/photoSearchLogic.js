// What a search of words and pictures shows, from its two answers
// (hooks/usePhotoSearch.js). Pure, so it can be tested without a catalog.

// Keyword matches come first, but only this many: the pictures below them are
// what the user pressed Enter for. "Show all" goes to the keyword matches.
export const WORDS_SHOWN = 24;
// Read to count them; past this the count reads "200+".
export const WORDS_READ = 200;

// `rows`: the keyword matches (up to WORDS_READ of them, in the grid's order).
// `found`: { ids, strong } of the visual search, nearest first, the first
// `strong` of them close to what was described. A photo both find is shown
// once, with the words. Without a single strong match to show, the nearest
// there are show at once, marked as such, instead of an empty page.
export function resultsOf(rows, found, { weaker = false } = {}) {
  const wordIds = rows.slice(0, WORDS_SHOWN).map((row) => row.asset_id);
  const shown = new Set(wordIds);
  const pictures = (found?.ids || []).map((id, index) => ({ id, strong: index < (found.strong || 0) })).filter(({ id }) => !shown.has(id));
  const strongIds = pictures.filter((picture) => picture.strong).map((picture) => picture.id);
  const all = weaker || (!wordIds.length && !strongIds.length);
  const pictureIds = pictures.map((picture) => picture.id);
  return {
    ids: [...wordIds, ...(all ? pictureIds : strongIds)],
    wordIds, pictureIds, strongIds, weaker: all,
    words: rows.length, moreWords: rows.length >= WORDS_READ,
  };
}

// The grid's sections for those results: which of its photos came from the
// words. By id, so a photo deleted since is simply no longer there. `foot`:
// the weaker matches are still to be asked for, below the pictures.
export function sectionsOf(items, reference, { foot = false } = {}) {
  if (reference?.query == null) return null;
  const wordIds = new Set(reference.wordIds);
  const words = items.filter((item) => wordIds.has(item.asset_id));
  const pictures = items.filter((item) => !wordIds.has(item.asset_id));
  return [
    ...(words.length ? [{ key: "words", items: words }] : []),
    { key: "pictures", items: pictures, foot },
  ];
}
