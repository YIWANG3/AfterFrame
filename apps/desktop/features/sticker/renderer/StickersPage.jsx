// The insert bar's Sticker, in the editor's right card: handwriting, which is a sticker once
// it is made, and the library, where a press on a sticker puts it on the photo. What this
// version lacks stays in its place, greyed, its title what it takes.

import { useTranslation } from "react-i18next";
import { Brush } from "lucide-react";
import ToolRow from "../../../src/components/editor/inspect/ToolRow";
import StickerLibrary from "./StickerLibrary";

/**
 * @param {object} props
 *   handwritingHint, libraryHint: what it takes, in words, where this version lacks it; else null
 *   onHandwriting(button): given the button pressed, as a panel's rows give theirs
 *   onPick(sticker): an entry of the library
 *   onBack(): Escape in the search
 */
export default function StickersPage({ handwritingHint = null, libraryHint = null, onHandwriting, onPick, onBack }) {
  const { t } = useTranslation("sticker");
  const row = (hint) => ({ locked: Boolean(hint), hint, value: hint ? t("editor:image.unavailable") : null });
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-3">
      <div className="flex flex-col gap-1.5 px-3 pb-3">
        <ToolRow testId="sticker-handwriting" icon={Brush} label={t("editor:text.addHandwriting")} {...row(handwritingHint)} onOpen={onHandwriting} />
        {libraryHint && <ToolRow label={t("library")} {...row(libraryHint)} />}
      </div>
      {!libraryHint && <StickerLibrary onPick={onPick} onEscape={onBack} />}
    </div>
  );
}
