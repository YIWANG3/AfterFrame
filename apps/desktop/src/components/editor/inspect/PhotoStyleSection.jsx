// The photo's corners, its shadow and its inner border. What the file would not show is
// greyed, and its title says what it takes: the corners are drawn once anything is around the
// photo (a margin, a ratio, a camera), the border only where a margin has room for it, and
// the shadow there too, or behind round corners. A drag of a slider, or in the border's colour
// picker, is live, and one step when it is let go of.

import { useTranslation } from "react-i18next";
import { SliderRow } from "../../../ui";
import InnerBorderRows from "../components/frame/InnerBorderRows";
import { patchPhotoStyle } from "../photoStyle";

/**
 * @param {object} props
 *   photo: the photo's style (photoStyle.js), or null: it has none
 *   onPhoto(style), onPhotoCommit(): it changed, live, and the change let go of
 *   isDrawn: whether the photo is in a frame, in which its style is drawn
 *     (imageMath.canvasActive)
 *   hasMargin: whether the artboard, as it is laid out, is wider than the photo on some side.
 *     A ratio chosen that is the photo's own leaves none
 */
export default function PhotoStyleSection({ photo = null, onPhoto, onPhotoCommit, isDrawn = true, hasMargin = true }) {
  const { t } = useTranslation("editor");
  const { radius = 0, shadow = 0 } = photo ?? {};
  const change = (patch) => onPhoto(patchPhotoStyle(photo, patch));

  const cornersNeed = isDrawn ? null : t("image.styleNeedsFrame");
  const borderNeeds = cornersNeed ?? (hasMargin ? null : t("image.styleNeedsMargin"));
  const shadowNeeds = radius > 0 ? cornersNeed : borderNeeds;
  // Not pointer-events-none: a title takes the pointer. The cursor is over what the rows set
  // themselves (a range's hand, a scrubbed number's arrows). A disabled range still has the
  // pointer's events, and would commit as it is let go of. The rows are laid out by a box of
  // their own: Chromium lays a fieldset out anew when a row comes into it, as the border's
  // sides do on the first move of its slider, and the drag would end there.
  const rows = (needs, draw) => (
    <fieldset
      disabled={!!needs}
      title={needs ?? undefined}
      className="min-w-0 disabled:opacity-35 [&:disabled_*]:!cursor-default"
    >
      <div className="flex flex-col gap-1.5">{draw(needs ? undefined : onPhotoCommit)}</div>
    </fieldset>
  );

  return (
    <div className="flex flex-col gap-1.5" data-frame-photo-style="true">
      {rows(cornersNeed, (onCommit) => (
        <SliderRow
          compact
          label={t("border.radius")}
          min={0} max={100}
          value={radius}
          onChange={(value) => change({ radius: value })}
          onCommit={onCommit}
          testId="frame-photo-radius"
        />
      ))}
      {rows(shadowNeeds, (onCommit) => (
        <SliderRow
          compact
          label={t("border.shadow")}
          min={0} max={100}
          value={shadow}
          onChange={(value) => change({ shadow: value })}
          onCommit={onCommit}
          testId="frame-photo-shadow"
        />
      ))}
      {rows(borderNeeds, (onCommit) => <InnerBorderRows photo={photo} onPhoto={onPhoto} onPhotoCommit={onCommit} />)}
    </div>
  );
}
