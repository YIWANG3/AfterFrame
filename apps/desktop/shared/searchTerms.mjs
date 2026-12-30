// Unicode whitespace and a pasted BOM: JS \s includes the BOM but not NEL.
// Also parsed by db/browse.py. Only a pair at a word boundary groups
// words. Punctuation between words says nothing (cats & dogs), unless it is
// quoted, a path or all there is: a lone quote matches one in a filename.
const PUNCTUATION = /^[\p{P}\p{Sm}]+$/u;
const ON_DISK = /^\/\/?[^/]+\//;
export function searchTerms(query) {
  const found = [...String(query ?? "").matchAll(/"([^"]+)"|“([^”]+)”|[^\s\u0085]+/gu)];
  const said = found.filter(([term, straight, curly]) => straight || curly || ON_DISK.test(term) || !PUNCTUATION.test(term));
  return (said.length ? said : found).map(([term, straight, curly]) => (straight || curly || term).toLowerCase());
}

export function matchesTerms(fields, terms) {
  return terms.every((term) => fields.some((value) => value != null && String(value).toLowerCase().includes(term)));
}
