// The strip at the right edge of the editor, always there: what is done to the photo as a whole.
// Each button has one panel of its own, whatever is selected: the one that is open is lit, a
// press of another goes straight there, and pressed again the lit one closes. None is lit with
// a layer selected, whose panel comes with it. What becomes a layer is put in by the bar at the
// bottom (InsertBar).
//
// A tool this version lacks is not here, or is locked, as its manifest says; until the edit has
// begun nothing opens. Both stay in their place, greyed, and still take the focus.

import { useTranslation } from "react-i18next";
import { Columns3, Crop, LoaderCircle, Scissors, Sparkles, SwatchBook } from "lucide-react";
import { RAIL_WIDTH } from "../imageMath";
import { PhotoFrame } from "../photoFrameIcon";

// Top to bottom; `name`: the tool's own, where the strip has room for a short one only.
const BUTTONS = [
  { key: "crop", icon: Crop },
  { key: "frame", icon: PhotoFrame },
  { key: "lut", icon: SwatchBook },
  { key: "cutout", icon: Scissors, name: "image.cutOut" },
  { key: "repaint", icon: Sparkles, name: "repaint:tool" },
  { key: "split", icon: Columns3 },
];

/**
 * @param {object} props
 *   at: the key of the one that is on (useRightCard's railKeyOf), or null: none
 *   canOpen: whether another can be opened: once the edit has begun
 *   lacking: the tools this version lacks, by key, as their manifests say they are then
 *     (features/index.js): "hidden", no button, or "locked", greyed; lockedHint: what those
 *     take, in words (DesktopOnly's LOCKED_HINT_KEY)
 *   unfit: the tools that are not for the picture there is, by key, each with why, in words:
 *     greyed too
 *   isRepainting: whether a repaint of this photo is being made
 *   onOpen(key), onClose(button): the latter of the one that is on, given its button
 */
export default function PhotoRail({ at, canOpen, lacking = {}, lockedHint, unfit = {}, isRepainting = false, onOpen, onClose }) {
  const { t } = useTranslation("editor");
  return (
    <div
      role="group"
      aria-label={t("rail.label")}
      data-photo-rail="true"
      data-editor-wheel-scope="rail"
      style={{ width: RAIL_WIDTH }}
      className="pointer-events-auto flex flex-none flex-col gap-0.5 self-start rounded-xl border border-border/60 bg-chrome/95 p-[3px] shadow-overlay backdrop-blur-xl"
    >
      {BUTTONS.filter(({ key }) => lacking[key] !== "hidden").map(({ key, icon, name }) => {
        const label = t(`rail.${key}`);
        const whyNot = lacking[key] ? lockedHint : unfit[key];
        const isOn = at === key;
        const isOff = !!whyNot || !canOpen;
        const isBusy = key === "repaint" && isRepainting;
        const Icon = isBusy ? LoaderCircle : icon;
        const full = name ? t(name) : null;
        return (
          <button
            key={key}
            type="button"
            data-testid={`tool-${key}`}
            aria-pressed={isOn}
            aria-disabled={isOff || undefined}
            aria-busy={isBusy || undefined}
            title={whyNot ? `${full ?? label} · ${whyNot}` : isBusy ? t("image.repainting") : full ?? undefined}
            onClick={(event) => {
              if (isOff) return;
              if (isOn) onClose(event.currentTarget);
              else onOpen(key);
            }}
            className={[
              "flex h-9 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[9px] text-[9.5px] leading-3 transition-colors",
              isOn ? "bg-[var(--fill-3)] text-text" : "text-muted",
              isOff ? `cursor-default ${isOn ? "" : "opacity-50"}` : !isOn && "hover:bg-[var(--fill-2)] hover:text-text",
            ].filter(Boolean).join(" ")}
          >
            <Icon className={`h-4 w-4 flex-none ${isBusy ? "animate-spin" : ""}`} />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
