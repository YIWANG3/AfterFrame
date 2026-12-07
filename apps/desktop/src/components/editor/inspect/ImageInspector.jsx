// Properties' panel of the photo (docs/edit-document.md 8.3, U2): Crop, which opens the crop
// tool, a row of the LUT that is on, which opens the LUT tool, and the photo's scene depth.
// Neither the crop nor the LUT is edited here: the row only reads the LUT, so opening this
// panel on a RAW does not ask for its own render of it (useLutSource stays with the LUT tool).

import { useTranslation } from "react-i18next";
import DepthSection from "./DepthSection";
import ToolRow from "./ToolRow";

/**
 * @param {object} props
 *   lut: the LUT on the photo ({ name, strength }) or null; hasLut: whether this version has
 *     the LUT tool (without it, no row)
 *   onCrop(button), onLut(button): open that tool; given the button pressed
 *   depth: DepthSection's props
 */
export default function ImageInspector({ lut = null, hasLut = false, onCrop, onLut, depth = {} }) {
  const { t } = useTranslation("editor");
  const lutValue = lut ? `${lut.name} · ${Math.round((lut.strength ?? 1) * 100)}%` : t("image.lutNone");
  return (
    <>
      <div className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-3">
        <ToolRow testId="image-crop" label={t("overlay.tools.crop")} onOpen={onCrop} />
        {hasLut && <ToolRow testId="image-lut" label={t("image.lut")} value={lutValue} onOpen={onLut} />}
      </div>
      <DepthSection {...depth} />
    </>
  );
}
