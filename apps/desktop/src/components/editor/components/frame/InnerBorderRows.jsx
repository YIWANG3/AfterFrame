// The inner border's rows in the artboard's panel: how wide the line around the photo is and,
// once there is one, which sides have it and its colour. A drag of the slider, or in the
// colour picker, is live and one step when it is let go of; a side is a step of its own.

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SliderRow } from "../../../../ui";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { DEFAULT_INNER_BORDER_COLOR, innerBorderOf, patchPhotoStyle } from "../../photoStyle";
import { SegGroup } from "../../text/controls";
import { COLOR_SWATCHES } from "../../textState";

// The editor's swatches, their near-black the line's own black.
const PRESETS = COLOR_SWATCHES.map((color) => (color === "#111111" ? DEFAULT_INNER_BORDER_COLOR : color));

/** @param {Array} edges  the sides in the order the panel has them, [[side, icon], …] */
export default function InnerBorderRows({ photo, onPhoto, onPhotoCommit, edges }) {
  const { t } = useTranslation("editor");
  const [pickerOpen, setPickerOpen] = useState(false);
  const swatchRef = useRef(null);
  const { width, color, sides } = innerBorderOf(photo);
  const change = (patch) => onPhoto(patchPhotoStyle(photo, patch));
  const commit = () => onPhotoCommit?.();

  return (
    <>
      <SliderRow
        compact
        label={t("border.innerBorder")}
        min={0} max={100}
        value={width}
        onChange={(innerBorderWidth) => change({ innerBorderWidth })}
        onCommit={commit}
        testId="frame-photo-inner-border"
      />
      {width > 0 && (
        <div className="flex items-center gap-2 pl-[56px]" data-frame-inner-border="true">
          <SegGroup
            className="min-w-0 flex-1"
            options={edges.map(([side, Icon]) => {
              const active = sides.includes(side);
              return {
                key: side,
                label: <Icon className="h-3.5 w-3.5" />,
                title: t(`border.innerBorderSide.${side}`),
                active,
                onClick: () => {
                  change({ innerBorderSides: active ? sides.filter((other) => other !== side) : [...sides, side] });
                  commit();
                },
              };
            })}
          />
          <button
            ref={swatchRef} type="button" title={t("border.innerBorderColor")}
            onClick={() => setPickerOpen((v) => !v)}
            className="h-6 w-6 shrink-0 cursor-pointer rounded border border-border/70"
            style={{ background: color }}
          />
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
        </div>
      )}
    </>
  );
}
