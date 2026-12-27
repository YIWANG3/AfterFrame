// The photo's inner border in its panel: how wide the line around the photo is on each side, as
// the margins are given, and its colour once there is a line. A drag of a number, or in the
// colour picker, is live and one step when it is let go of.

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { DEFAULT_INNER_BORDER_COLOR, PHOTO_SIDES, innerBorderOf, patchPhotoStyle } from "../../photoStyle";
import { COLOR_SWATCHES } from "../../textState";
import EdgeInputs from "./EdgeInputs";

// The editor's swatches, their near-black the line's own black.
const PRESETS = COLOR_SWATCHES.map((color) => (color === "#111111" ? DEFAULT_INNER_BORDER_COLOR : color));

export default function InnerBorderRows({ style, onStyle, onStyleCommit }) {
  const { t } = useTranslation("editor");
  const [pickerOpen, setPickerOpen] = useState(false);
  const swatchRef = useRef(null);
  const { widths, color } = innerBorderOf(style);
  const change = (patch) => onStyle(patchPhotoStyle(style, patch));
  const commit = () => onStyleCommit?.();

  return (
    <EdgeInputs
      data-frame-inner-border="true"
      label={t("border.innerBorder")}
      values={widths}
      onChange={(innerBorderWidths) => change({ innerBorderWidths })}
      onCommit={commit}
    >
      {PHOTO_SIDES.some((side) => widths[side] > 0) && (
        <button
          ref={swatchRef} type="button" title={t("border.innerBorderColor")}
          onClick={() => setPickerOpen((v) => !v)}
          className="h-[18px] w-[18px] shrink-0 cursor-pointer rounded-full border border-border/70"
          style={{ background: color }}
        />
      )}
      {pickerOpen && (
        <ColorPickerPopover
          anchorEl={swatchRef.current}
          // One closed in the middle of a drag (Escape) keeps what it had come to.
          onClose={() => { setPickerOpen(false); commit(); }}
          color={color}
          onChange={(innerBorderColor) => change({ innerBorderColor })}
          onCommit={commit}
          presets={PRESETS}
          showOpacity={false}
        />
      )}
    </EdgeInputs>
  );
}
