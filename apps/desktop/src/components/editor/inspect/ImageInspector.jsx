// Properties' panel of the photo (docs/edit-document.md 8.3): a row for each of the photo's own
// tools, which opens it (Crop, the LUT with the one that is on, Cut Out Subject and AI
// Repaint), the photo's versions, its corners, shadow and inner border, and its scene depth.
// Of the LUT that is on, its strength and what takes it off are here; which one it is is
// chosen where its row leads. Opening this panel on a RAW does not ask for its own render of
// it (useLutSource).

import { useTranslation } from "react-i18next";
import LutRow from "../../../../features/lut/renderer/LutRow.jsx";
import DepthSection from "./DepthSection";
import PhotoStyleSection from "./PhotoStyleSection";
import ToolRow from "./ToolRow";
import VersionsSection from "./VersionsSection";

/**
 * @param {object} props
 *   canOpen: whether the rows can be pressed: once the edit has begun
 *   lut: the LUT on the photo ({ name, strength }) or null. With `onStrength(strength, { commit })`
 *     and `onRemove()` it is changed here too, `fault` why it can't be applied (LutRow)
 *   hasLut: whether this version has the LUT tool (without it, no row)
 *   onCrop(button), onLut(button): open that tool; given the button pressed
 *   cutout: { onOpen(button), locked, hint }: locked where this version can't cut a subject
 *     out, hint what it takes, in words (DesktopOnly's LOCKED_HINT_KEY)
 *   repaint: { onOpen(button), busy }: busy while a repaint of this photo is being made
 *   versions: VersionsSection's props, or null: no section
 *   style: PhotoStyleSection's props, or null: no section (on a camera's display the photo has
 *     the display's corners)
 *   depth: DepthSection's props
 */
export default function ImageInspector({
  canOpen = true, lut = null, hasLut = false, onCrop, onLut, cutout = {}, repaint = {}, versions = null, style = null, depth = {},
}) {
  const { t } = useTranslation("editor");
  const strength = lut?.strength ?? 1;
  const isLutHere = hasLut && !!lut?.onStrength;
  // Its strength is said once: by the slider where there is one.
  const lutValue = !lut ? t("image.lutNone") : isLutHere ? lut.name : `${lut.name} · ${Math.round(strength * 100)}%`;
  return (
    <>
      <div className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-3">
        <ToolRow testId="image-crop" label={t("overlay.tools.crop")} locked={!canOpen} onOpen={onCrop} />
        {hasLut && <ToolRow testId="image-lut" label={t("image.lut")} value={lutValue} locked={!canOpen} onOpen={onLut} />}
        {isLutHere && <LutRow strength={strength} fault={lut.fault ?? null} onStrength={lut.onStrength} onRemove={lut.onRemove} />}
        <ToolRow
          testId="image-cutout"
          label={t("image.cutOut")}
          value={cutout.locked ? t("image.unavailable") : null}
          locked={cutout.locked || !canOpen}
          hint={cutout.locked ? cutout.hint : undefined}
          onOpen={cutout.onOpen}
        />
        <ToolRow testId="image-repaint" label={t("repaint:tool")} value={repaint.busy ? t("image.repainting") : null} locked={!canOpen} onOpen={repaint.onOpen} />
      </div>
      {versions && <VersionsSection {...versions} />}
      {style && (
        <div className="border-b border-border/60 px-4 py-3">
          <PhotoStyleSection {...style} />
        </div>
      )}
      <DepthSection {...depth} />
    </>
  );
}
