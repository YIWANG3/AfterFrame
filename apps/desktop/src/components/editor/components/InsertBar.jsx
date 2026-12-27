// The card over the panel and the rail: what can be put into the edit. Text, a sticker, an image
// and a shape become a layer, Shape asking which in a menu (ShapeMenu), Frame opens the
// templates; Frame and Sticker have a page in the panel under the bar (`page`, the one it
// shows) and are pressed while theirs is open.
//
// What can't be used now stays in its place, greyed, and still takes the focus, so that a
// button the keys are on keeps it (docs/focus-design.md). From Crop and Split too something is
// put in: they are left for it (useInsert).

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Cannabis, Image as ImageIcon, Shapes, Type } from "lucide-react";
import { PhotoFrame } from "../photoFrameIcon";
import ShapeMenu from "./ShapeMenu";

const BUTTONS = [
  { key: "text", icon: Type },
  { key: "frame", icon: PhotoFrame, page: "frames" },
  { key: "sticker", icon: Cannabis, page: "stickers" },
  { key: "image", icon: ImageIcon },
  { key: "shape", icon: Shapes },
];

/**
 * @param {object} props
 *   isEnabled: whether the edit can take something now
 *   page: the page open in the panel (useRightCard), or null
 *   stickersHint, imageHint: where this version can't do that one, what it takes, in words
 *     (DesktopOnly's LOCKED_HINT_KEY); else null
 *   onText, onFrame, onSticker, onImage: given the button pressed
 *   onShape(kind): the kind picked in Shape's menu
 */
export default function InsertBar({
  isEnabled, page = null, stickersHint = null, imageHint = null,
  onText, onFrame, onSticker, onImage, onShape,
}) {
  const { t } = useTranslation("editor");
  // The Shape button while its menu is open, else null.
  const [shapeAnchor, setShapeAnchor] = useState(null);
  const toggleShapes = (button) => setShapeAnchor((was) => (was ? null : button));
  const press = { text: onText, frame: onFrame, sticker: onSticker, image: onImage, shape: toggleShapes };
  const hints = { sticker: stickersHint, image: imageHint };
  return (
    <div
      role="group"
      aria-label={t("insert.label")}
      data-insert-bar="true"
      data-editor-wheel-scope="insert"
      // 60 high with its (transparent) border.
      className="pointer-events-auto col-span-2 grid grid-cols-5 gap-1 rounded-xl border border-border/60 bg-chrome/95 p-[7px] shadow-overlay backdrop-blur-xl"
    >
      {BUTTONS.map(({ key, icon: Icon, page: own }) => {
        const label = t(`insert.${key}`);
        const hint = hints[key];
        const isOff = !isEnabled || !!hint;
        const isOpen = !!own && page === own;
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
              "flex h-11 min-w-0 flex-col items-center justify-center gap-[3px] rounded-app text-[10px] transition-colors",
              isOpen ? "bg-[var(--fill-3)] text-text" : "bg-[var(--fill)] text-muted",
              isOff ? "cursor-default opacity-50" : !isOpen && "hover:bg-[var(--fill-2)] hover:text-text",
            ].filter(Boolean).join(" ")}
          >
            <Icon className="h-4 w-4 flex-none" strokeWidth={1.75} />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
      {shapeAnchor && <ShapeMenu anchor={shapeAnchor} onPick={onShape} onClose={() => setShapeAnchor(null)} />}
    </div>
  );
}
