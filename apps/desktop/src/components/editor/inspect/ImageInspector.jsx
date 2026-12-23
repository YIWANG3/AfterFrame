// Properties' panel of the photo (docs/edit-document.md 8.3): a row for each of the photo's own
// tools, which opens it (Crop, the LUT with the one that is on, Cut Out Subject, which is the
// Sticker tool, and AI Repaint), the photo's versions and its scene depth. Neither the crop nor
// the LUT is edited here: the row only reads the LUT, so opening this panel on a RAW does not
// ask for its own render of it (useLutSource stays with the LUT tool).

import { useTranslation } from "react-i18next";
import DepthSection from "./DepthSection";
import ToolRow from "./ToolRow";
import VersionsSection from "./VersionsSection";

/**
 * @param {object} props
 *   lut: the LUT on the photo ({ name, strength }) or null; hasLut: whether this version has
 *     the LUT tool (without it, no row)
 *   onCrop(button), onLut(button): open that tool; given the button pressed
 *   cutout: { onOpen(button), locked, hint }: locked where this version can't cut a subject
 *     out, hint what it takes, in words (DesktopOnly's LOCKED_HINT_KEY)
 *   repaint: { onOpen(button), busy }: busy while a repaint of this photo is being made
 *   versions: VersionsSection's props, or null: no section
 *   depth: DepthSection's props
 */
export default function ImageInspector({ lut = null, hasLut = false, onCrop, onLut, cutout = {}, repaint = {}, versions = null, depth = {} }) {
  const { t } = useTranslation("editor");
  const lutValue = lut ? `${lut.name} · ${Math.round((lut.strength ?? 1) * 100)}%` : t("image.lutNone");
  return (
    <>
      <div className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-3">
        <ToolRow testId="image-crop" label={t("overlay.tools.crop")} onOpen={onCrop} />
        {hasLut && <ToolRow testId="image-lut" label={t("image.lut")} value={lutValue} onOpen={onLut} />}
        <ToolRow
          testId="image-cutout"
          label={t("image.cutOut")}
          value={cutout.locked ? t("image.unavailable") : null}
          locked={cutout.locked}
          hint={cutout.hint}
          onOpen={cutout.onOpen}
        />
        <ToolRow testId="image-repaint" label={t("repaint:tool")} value={repaint.busy ? t("image.repainting") : null} onOpen={repaint.onOpen} />
      </div>
      {versions && <VersionsSection {...versions} />}
      <DepthSection {...depth} />
    </>
  );
}
