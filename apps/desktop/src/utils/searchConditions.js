// The conditions a description names ("last year", "four stars", "shot on
// Hasselblad"), as shared/semanticDescription.mjs reads them, written as the
// filter bar's own: they show as chips there, and are changed or taken off
// like any other.

// `names`: the cameras of the library with their makes (semanticVocabulary).
export function conditionsOf(parsed, names, current = {}) {
  const { asset_type: type, ...filters } = parsed.filters;
  // The filter bar has cameras, not makes: a make is every camera of it. One
  // the library has no camera of still narrows, to nothing.
  if (parsed.make && !filters.camera) {
    const make = parsed.make.toLowerCase();
    const cameras = (names?.cameras || []).filter((camera) => `${camera.make || ""} ${camera.value}`.toLowerCase().includes(make));
    filters.camera = cameras.length > 1 ? cameras.map((camera) => camera.value) : cameras[0]?.value || parsed.make;
  }
  // In a merged RAW+JPG pair the JPEG is the photo in the grid, so "RAW" is a
  // RAW of its own or a photo that has one.
  if (type === "raw") {
    if (current.any_of) filters.asset_type = type;
    else filters.any_of = [{ asset_type: "raw" }, { has_raw: "with" }];
  }
  return { ...current, ...filters };
}
