// The bar at the bottom of the stage: what can be put on the photo. Text, a sticker, an image
// and a shape each become a layer, selected, with its panel on the right. Sticker opens the
// library there and is pressed while that is open; Shape asks which in a menu (ShapeMenu).
//
// What can't be used now stays in its place, greyed, and still takes the focus, so that a
// button the keys are on keeps it (docs/focus-design.md). From Crop and Split too something is
// put in: they are left for it (useInsert).

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Cannabis, Image as ImageIcon, Plus, Shapes, Type } from "lucide-react";
import { INSERT_BAR_EDGE, INSERT_BAR_HEIGHT } from "../imageMath";
import ShapeMenu from "./ShapeMenu";

const BUTTONS = [
  { key: "text", icon: Type },
  { key: "sticker", icon: Cannabis, page: "stickers" },
  { key: "image", icon: ImageIcon },
  { key: "shape", icon: Shapes },
];

/**
 * @param {object} props
 *   centerX: where across the viewport its middle is: the stage's
 *   isEnabled: whether the edit can take something now
 *   page: the page open in the panel (useRightCard), or null
 *   stickersHint, imageHint: where this version can't do that one, what it takes, in words
 *     (DesktopOnly's LOCKED_HINT_KEY); else null
 *   onText, onSticker, onImage: given the button pressed
 *   onShape(kind): the kind picked in Shape's menu
 */
export default function InsertBar({
  centerX, isEnabled, page = null, stickersHint = null, imageHint = null,
  onText, onSticker, onImage, onShape,
}) {
  const { t } = useTranslation("editor");
  // The Shape button while its menu is open, else null.
  const [shapeAnchor, setShapeAnchor] = useState(null);
  const toggleShapes = (button) => setShapeAnchor((was) => (was ? null : button));
  const press = { text: onText, sticker: onSticker, image: onImage, shape: toggleShapes };
  const hints = { sticker: stickersHint, image: imageHint };
  return (
    <div
      role="group"
      aria-label={t("insert.label")}
      data-insert-bar="true"
      data-editor-wheel-scope="insert"
      style={{ left: centerX, bottom: INSERT_BAR_EDGE, height: INSERT_BAR_HEIGHT }}
      className="pointer-events-auto absolute z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-border/60 bg-chrome/95 px-1 shadow-overlay backdrop-blur-xl"
    >
      <span aria-hidden="true" className="select-none whitespace-nowrap px-2 text-[11px] text-muted2">{t("insert.label")}</span>
      {BUTTONS.map(({ key, icon: Icon, page: own }) => {
        const label = t(`insert.${key}`);
        const hint = hints[key];
        const isOff = !isEnabled || !!hint;
        const isOpen = own ? page === own : key === "shape" && !!shapeAnchor;
        return (
          <button
            key={key}
            type="button"
            data-testid={`insert-${key}`}
            aria-pressed={own ? isOpen : undefined}
            {...(key === "shape" && { "aria-haspopup": "menu", "aria-expanded": !!shapeAnchor })}
            aria-disabled={isOff || undefined}
            title={hint ? `${label} · ${hint}` : undefined}
            onClick={(event) => {
              if (!isOff) press[key](event.currentTarget);
            }}
            className={[
              "flex h-7 flex-none items-center gap-1.5 rounded-[8px] px-2 text-[11px] transition-colors",
              isOpen ? "bg-[var(--fill-3)] text-text" : "text-muted",
              isOff ? "cursor-default opacity-50" : !isOpen && "hover:bg-[var(--fill-2)] hover:text-text",
            ].filter(Boolean).join(" ")}
          >
            <span className="relative flex-none pr-[5px]">
              <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
              <Plus className="absolute -right-px -top-1 h-2 w-2" strokeWidth={3} />
            </span>
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
      {shapeAnchor && <ShapeMenu anchor={shapeAnchor} onPick={onShape} onClose={() => setShapeAnchor(null)} />}
    </div>
  );
}
