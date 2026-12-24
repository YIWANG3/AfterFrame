// The card over the properties panel: what can be put into the edit. Text, a sticker, an image
// and a shape become a layer, Frame opens the templates; Frame and Sticker have a page in the
// panel under the bar (`page`, the one it shows) and are pressed while theirs is open.
//
// What can't be used now stays in its place, greyed, and still takes the focus, so that a
// button the keys are on keeps it (docs/focus-design.md); in Split, where nothing is put in
// for as long as it is open, the bar is no tab stop either.

import { useTranslation } from "react-i18next";
import { Blend, Cannabis, Image as ImageIcon, Type } from "lucide-react";
import { PhotoFrame } from "../photoFrameIcon";

const BUTTONS = [
  { key: "text", icon: Type },
  { key: "frame", icon: PhotoFrame, page: "frames" },
  { key: "sticker", icon: Cannabis, page: "stickers" },
  { key: "image", icon: ImageIcon },
  { key: "shape", icon: Blend },
];

/**
 * @param {object} props
 *   isEnabled: whether the edit can take something now
 *   inSplit: whether the panel is Split's
 *   page: the page open in the panel (useRightCard), or null
 *   stickersHint, imageHint: where this version can't do that one, what it takes, in words
 *     (DesktopOnly's LOCKED_HINT_KEY); else null
 *   onText, onFrame, onSticker, onImage, onShape: given the button pressed
 */
export default function InsertBar({
  isEnabled, inSplit = false, page = null, stickersHint = null, imageHint = null,
  onText, onFrame, onSticker, onImage, onShape,
}) {
  const { t } = useTranslation("editor");
  const press = { text: onText, frame: onFrame, sticker: onSticker, image: onImage, shape: onShape };
  const hints = { sticker: stickersHint, image: imageHint };
  return (
    <div
      role="group"
      aria-label={t("insert.label")}
      data-insert-bar="true"
      data-editor-wheel-scope="insert"
      // 60 high with its (transparent) border.
      className="pointer-events-auto grid flex-none grid-cols-5 gap-1 rounded-xl border border-border/60 bg-chrome/95 p-[7px] shadow-overlay backdrop-blur-xl"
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
            aria-disabled={isOff || undefined}
            tabIndex={inSplit ? -1 : undefined}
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
    </div>
  );
}
