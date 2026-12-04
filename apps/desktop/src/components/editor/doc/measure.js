// How wide a text is, for the layout (env.measure): asked for on every pointer move of
// a margin or a crop, and each answer of the DOM's is a layout of the page. A width is in
// proportion to the size, so it is asked for once, at one size, and kept until the fonts
// change.
//
// The words are as the layout gives them, before a text's case is applied (4.7).

// Big enough that neither hinting nor the DOM's 1/64 px is felt at any other size, and
// small enough that a long line of it does not reach from where the measuring element
// is out of sight (measureTextWidthDOM) into the window.
const MEASURED_AT = 200;

// Every letter typed is another text.
const MOST_KEPT = 2000;

/**
 * @param {Function} dom  (text, { fontPx, weight, italic, family, tracking }) → px, as it
 *   is drawn: textState.measureTextWidthDOM
 * @param {object} options
 *   fonts: what says that fonts have loaded (document.fonts). Until one has, a text in
 *     it is as wide as in another
 *   onFonts(): some have, and what was known is forgotten: a layout made before is another's
 * @returns {{ measure, close }} measure: as resolveArtboard's env has it.
 *   close(): no more of `fonts`
 */
export function createMeasure(dom, { fonts = null, onFonts = null } = {}) {
  const widths = new Map(); // at MEASURED_AT

  function measure(text, { fontPx, weight, italic, family, tracking }) {
    const font = { weight, italic: !!italic, family, tracking: tracking || 0 };
    const key = JSON.stringify([text, font]);
    let width = widths.get(key);
    if (width === undefined) {
      width = dom(text, { ...font, fontPx: MEASURED_AT });
      if (widths.size >= MOST_KEPT) widths.clear();
      widths.set(key, width);
    }
    return (width * fontPx) / MEASURED_AT;
  }

  function fontsLoaded() {
    widths.clear();
    onFonts?.();
  }

  fonts?.addEventListener("loadingdone", fontsLoaded);
  return { measure, close: () => fonts?.removeEventListener("loadingdone", fontsLoaded) };
}
