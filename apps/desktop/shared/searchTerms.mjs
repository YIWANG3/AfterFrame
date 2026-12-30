// Unicode whitespace and a pasted BOM: JS \s includes the BOM but not NEL.
// Also parsed by db/browse.py. Only a pair at a word boundary groups
// words. A lone quote still matches a literal quote in a filename.
export function searchTerms(query) {
  const terms = [];
  for (const match of String(query ?? "").matchAll(/"([^"]+)"|“([^”]+)”|[^\s\u0085]+/gu)) {
    terms.push((match[1] || match[2] || match[0]).toLowerCase());
  }
  return terms;
}

export function matchesTerms(fields, terms) {
  return terms.every((term) => fields.some((value) => value != null && String(value).toLowerCase().includes(term)));
}
