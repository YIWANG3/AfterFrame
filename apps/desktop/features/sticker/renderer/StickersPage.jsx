// The insert bar's Sticker, in the editor's right card: the library, where a press on a sticker
// puts it on the photo. Where this version lacks it, the bar's button is greyed.

import StickerLibrary from "./StickerLibrary";

/**
 * @param {object} props
 *   onPick(sticker): an entry of the library
 *   onBack(): Escape in the search
 */
export default function StickersPage({ onPick, onBack }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-3">
      <StickerLibrary onPick={onPick} onEscape={onBack} />
    </div>
  );
}
