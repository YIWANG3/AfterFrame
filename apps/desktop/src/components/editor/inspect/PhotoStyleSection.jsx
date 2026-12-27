// The photo's corners, its shadow and its inner border, in the artboard's section once anything
// is around the photo (a margin, a ratio, a camera), without which none of them is drawn. The
// border is drawn only where a margin has room for it, and the shadow there too, or behind round
// corners: with a ratio that leaves none they are greyed, and their title says what it takes. A
// drag of a slider, or in the border's colour picker, is live, and one step when it is let go of.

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

  const borderNeeds = hasMargin ? null : t("image.styleNeedsMargin");
  const shadowNeeds = radius > 0 ? null : borderNeeds;
  // Not pointer-events-none: a title takes the pointer. The cursor is over what the rows set
  // themselves (a range's hand, a scrubbed number's arrows). The rows are laid out by a box of
  // their own: Chromium lays a fieldset out anew when a row comes into it, as the border's
  // sides do on the first move of its slider, and the drag would end there.
  const rows = (needs, children) => (
    <fieldset
      disabled={!!needs}
      title={needs ?? undefined}
      className="min-w-0 disabled:opacity-35 [&:disabled_*]:!cursor-default"
    >
      <div className="flex flex-col gap-1.5">{children}</div>
    </fieldset>
  );

  return (
    <div className="flex flex-col gap-1.5" data-frame-photo-style="true">
      {rows(null, (
        <SliderRow
          compact
          label={t("border.radius")}
          min={0} max={100}
          value={radius}
          onChange={(value) => change({ radius: value })}
          onCommit={onStyleCommit}
          testId="frame-photo-radius"
        />
      ))}
      {rows(shadowNeeds, (
        <SliderRow
          compact
          label={t("border.shadow")}
          min={0} max={100}
          value={shadow}
          onChange={(value) => change({ shadow: value })}
          onCommit={onStyleCommit}
          testId="frame-photo-shadow"
        />
      ))}
      {rows(borderNeeds, <InnerBorderRows style={style} onStyle={onStyle} onStyleCommit={onStyleCommit} />)}
    </div>
  );
}
