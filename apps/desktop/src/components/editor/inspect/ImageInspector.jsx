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
 *   lacking: the pages this version lacks, by key, as their manifests say they are then
 *     (features/index.js): "hidden", no row, or "locked", the row greyed; lockedHint: what
 *     those take, in words (DesktopOnly's LOCKED_HINT_KEY)
 *   lut: the LUT on the photo, or null: its name, and LutRow's props (its strength, what is
 *     wrong with it, and what changes it and takes it off)
 *   onCrop(button), onLut(button), onCutOut(button): open those; given the button pressed
 *   repaint: { onOpen(button), busy }: busy while a repaint of this photo is being made
 *   versions: VersionsSection's props, or null: no section
 *   style: PhotoStyleSection's props, or null: no section (on a camera's display the photo has
 *     the display's corners)
 *   depth: DepthSection's props
 */
export default function ImageInspector({
  canOpen, lacking = {}, lockedHint, lut = null, onCrop, onLut, onCutOut, repaint = {}, versions = null, style = null, depth = {},
}) {
  const { t } = useTranslation("editor");
  const pageRow = (key, label, value, onOpen) => {
    const how = lacking[key];
    if (how === "hidden") return null;
    return (
      <ToolRow
        testId={`image-${key}`}
        label={label}
        value={how ? t("image.unavailable") : value}
        locked={!!how || !canOpen}
        hint={how ? lockedHint : undefined}
        onOpen={onOpen}
      />
    );
  };
  return (
    <>
      <div className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-3">
        <ToolRow testId="image-crop" label={t("overlay.tools.crop")} locked={!canOpen} onOpen={onCrop} />
        {pageRow("lut", t("image.lut"), lut ? lut.name : t("image.lutNone"), onLut)}
        {!lacking.lut && lut && <LutRow strength={lut.strength ?? 1} fault={lut.fault ?? null} onStrength={lut.onStrength} onRemove={lut.onRemove} />}
        {pageRow("cutout", t("image.cutOut"), null, onCutOut)}
        {pageRow("repaint", t("repaint:tool"), repaint.busy ? t("image.repainting") : null, repaint.onOpen)}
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
