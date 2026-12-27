// The strip on the right of the panel, always there: the artboard, and what is done to the photo
// as a whole. Each button has one panel of its own, whatever is selected. The one that is on is
// lit, and a press of another goes straight there, whatever is open: no panel needs a way back.
// None is lit with a layer selected, whose panel comes with it. What becomes a layer is put in
// by the insert bar over them.
//
// A tool this version lacks is not here, or is locked, as its manifest says; until the edit has
// begun nothing opens. Both stay in their place, greyed, and still take the focus.

import { useTranslation } from "react-i18next";
import { Columns3, Crop, LoaderCircle, RectangleHorizontal, Scissors, Sparkles, SwatchBook } from "lucide-react";
import { RAIL_WIDTH } from "../imageMath";

// Top to bottom; `name`: the tool's own, where the strip has room for a short one only.
const BUTTONS = [
  { key: "artboard", icon: RectangleHorizontal },
  { key: "crop", icon: Crop },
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
 *   isRepainting: whether a repaint of this photo is being made
 *   onOpen(key): of any but the one that is on
 */
export default function PhotoRail({ at, canOpen, lacking = {}, lockedHint, isRepainting = false, onOpen }) {
  const { t } = useTranslation("editor");
  return (
    <div
      role="group"
      aria-label={t("rail.label")}
      data-photo-rail="true"
      data-editor-wheel-scope="rail"
      style={{ width: RAIL_WIDTH }}
      className="pointer-events-auto col-start-2 row-start-2 flex flex-col gap-1 self-start rounded-xl border border-border/60 bg-chrome/95 p-[3px] shadow-overlay backdrop-blur-xl"
    >
      {BUTTONS.filter(({ key }) => lacking[key] !== "hidden").map(({ key, icon, name }) => {
        const label = t(`rail.${key}`);
        const lacks = !!lacking[key];
        const isOn = at === key;
        const isOff = lacks || (!canOpen && !isOn);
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
            title={lacks ? `${full ?? label} · ${lockedHint}` : isBusy ? t("image.repainting") : full ?? undefined}
            onClick={() => {
              if (!isOff && !isOn) onOpen(key);
            }}
            className={[
              "flex h-11 min-w-0 flex-col items-center justify-center gap-[3px] rounded-app text-[10px] transition-colors",
              isOn ? "bg-[var(--fill-3)] text-text" : "text-muted",
              isOff ? "cursor-default opacity-50" : !isOn && "hover:bg-[var(--fill-2)] hover:text-text",
            ].filter(Boolean).join(" ")}
          >
            <Icon className={`h-4 w-4 flex-none ${isBusy ? "animate-spin" : ""}`} strokeWidth={1.75} />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
