// One index per open palette. Never index asset metadata or retain a previous
// library's names. The caller loads the pronunciation dictionary on demand.
function compact(value) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}

function spellings(value, pinyin) {
  const name = compact(value);
  if (!pinyin || !/\p{Script=Han}/u.test(name)) return [name];
  const syllables = pinyin(name, { type: "array", toneType: "none", v: true });
  return [name, syllables.join(""), syllables.map((part) => part[0]).join("")];
}

// Rank the name above aliases and paths. Within names, exact beats prefix
// beats substring. Keep source order for ties, including namesakes.
export function quickJumpSearch(rows, pinyin) {
  const cache = new Map();
  function rank(text, query, phonetic) {
    if (!cache.has(text)) cache.set(text, spellings(text, pinyin));
    let best = Infinity;
    cache.get(text).forEach((key, i) => {
      const needle = i === 0 ? query : phonetic;
      if (!needle) return;
      const at = key.indexOf(needle);
      if (at >= 0) best = Math.min(best, (key === needle ? 0 : at === 0 ? 3 : 6) + i);
    });
    return best;
  }
  return (input) => {
    const query = compact(input);
    if (!query) return rows;
    // An IME can separate syllables with apostrophes. Keep literal names intact.
    const phonetic = query.replace(/['’]/g, "");
    const matches = [];
    for (const row of rows) {
      let score = rank(row.name, query, phonetic);
      if (score === Infinity) {
        for (const alias of row.aliases || []) score = Math.min(score, 9 + rank(alias, query, phonetic));
        if (row.path) score = Math.min(score, 18 + rank(row.path, query, phonetic));
      }
      if (score < Infinity) matches.push({ row, score });
    }
    return matches.sort((a, b) => a.score - b.score).map((match) => match.row);
  };
}

// Resolve the collection tree once for all rows. A broken cycle must not
// prevent the rest of the library from opening.
export function collectionRows(collections) {
  const byId = new Map(collections.filter((c) => c.kind === "manual").map((c) => [c.collection_id, c]));
  const rows = [];
  for (const collection of collections) {
    const { name, kind, collection_id: id } = collection;
    if (kind === "smart") {
      if (collection.rules) rows.push({ kind, id, name, collection });
      continue;
    }
    if (kind !== "manual") continue;
    const parents = [];
    const seen = new Set([id]);
    let parent = byId.get(collection.parent_collection_id);
    while (parent && !seen.has(parent.collection_id)) {
      parents.push(parent.name);
      seen.add(parent.collection_id);
      parent = byId.get(parent.parent_collection_id);
    }
    rows.push({ kind, id, name, path: parents.reverse().join(" / ") });
  }
  return rows;
}
