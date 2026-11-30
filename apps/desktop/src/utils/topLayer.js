// Settings, the confirm and the Add Tags and Find by List dialogs mark their
// root with this attribute: they open over the lightbox too (⌘,, Delete, T),
// and on macOS a video's picture is a native layer above the whole page, which
// hides while any of them is open (hooks/useNativeVideo.js).
//
// Who gets the keys while something is open is ui/layers.js's to say, not
// this attribute's.
export const TOP_LAYER_ATTR = "data-top-layer";

export function topLayerOpen() {
  return typeof document !== "undefined" && !!document.querySelector(`[${TOP_LAYER_ATTR}]`);
}
