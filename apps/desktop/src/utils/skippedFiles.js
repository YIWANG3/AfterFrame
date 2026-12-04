// The import summary's account of the files it skipped: the sidecar's
// `skipped_unsupported.by_extension` ({".docx": 3, ".zip": 1, "": 2}) as one
// line, most frequent first — "DOCX ×3 · ZIP ×1 · no extension ×2".
export function describeSkippedExtensions(byExtension, noExtensionLabel = "?") {
  return Object.entries(byExtension || {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([ext, count]) => `${ext ? ext.replace(/^\./, "").toUpperCase() : noExtensionLabel} ×${count}`)
    .join(" · ");
}

// The files an import couldn't read (the sidecar's `unreadable`: a count and
// the first paths), by name: the first few, then how many more —
// "IMG_1.jpg · IMG_7.jpg · +12 more".
export function describeUnreadableFiles(unreadable, more = (count) => `+${count}`, shown = 3) {
  const names = (unreadable?.paths || []).slice(0, shown).map((file) => file.split(/[\\/]/).pop());
  const rest = (unreadable?.count || 0) - names.length;
  return [...names, ...(rest > 0 ? [more(rest)] : [])].join(" · ");
}
