// An import that ended because a folder it was given isn't there: the drive
// or network share it is on isn't connected, or went during the import
// (#518). The sidecar's job error is "import_source_unavailable: <folder>"
// (reverse_lookup.ImportSourceUnavailable); this is the folder, or null for
// any other failure.
export function unavailableImportSource(text) {
  const match = /\bimport_source_unavailable: (.+)$/s.exec(String(text || ""));
  return match ? match[1].trim() || null : null;
}
