// The photo's corners, its shadow and its inner border, in its panel. The corners are there
// always: with nothing around the photo the artboard's background shows behind them. The shadow
// is drawn behind round corners or in a margin, the border only in a margin: each is there once
// it can be. A drag of a slider or a number, or in the border's colour picker, is live, and one
// step when it is let go of.

import { useTranslation } from "react-i18next";
import { SliderRow } from "../../../ui";
import InnerBorderRows from "../components/frame/InnerBorderRows";
import { patchPhotoStyle } from "../photoStyle";

/**
 * @param {object} props
 *   style: the photo's (photoStyle.js), or null: it has none
 *   onStyle(style), onStyleCommit(): it changed, live, and the change let go of
 *   hasMargin: whether the artboard, as it is laid out, is wider than the photo on some side.
 *     A ratio chosen that is the photo's own leaves none
 */
export default function PhotoStyleSection({ style, onStyle, onStyleCommit, hasMargin }) {
  const { t } = useTranslation("editor");
  const { radius = 0, shadow = 0 } = style ?? {};
  const change = (patch) => onStyle(patchPhotoStyle(style, patch));

  return (
    <div className="flex flex-col gap-1.5" data-frame-photo-style="true">
      <SliderRow
        compact
        label={t("border.radius")}
        min={0} max={100}
        value={radius}
        onChange={(value) => change({ radius: value })}
        onCommit={onStyleCommit}
        testId="frame-photo-radius"
      />
      {(radius > 0 || hasMargin) && (
        <SliderRow
          compact
          label={t("border.shadow")}
          min={0} max={100}
          value={shadow}
          onChange={(value) => change({ shadow: value })}
          onCommit={onStyleCommit}
          testId="frame-photo-shadow"
        />
      )}
      {hasMargin && (
        <div className="pt-2">
          <InnerBorderRows style={style} onStyle={onStyle} onStyleCommit={onStyleCommit} />
        </div>
      )}
    </div>
  );
}
