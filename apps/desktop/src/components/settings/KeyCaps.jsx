// A shortcut as a row of key caps, one per key. The keys macOS writes as
// symbols are drawn with lucide icons: as characters they come out of whatever
// font has them, each at its own size. The character stays in the text for
// screen readers.

import {
  ArrowBigUp, ArrowDown, ArrowDownRight, ArrowLeft, ArrowRight, ArrowRightToLine, ArrowUp, ArrowUpLeft,
  ChevronUp, Command, CornerDownLeft, Delete, Option,
} from "lucide-react";
import { keysOf, shortcutPlatform } from "../../shortcuts/store";

const ARROW_ICONS = { ArrowLeft, ArrowRight, ArrowUp, ArrowDown };
const MAC_ICONS = {
  ...ARROW_ICONS,
  Mod: Command, Alt: Option, Ctrl: ChevronUp, Shift: ArrowBigUp,
  // Forward delete is the backspace icon mirrored; lucide has no other.
  Enter: CornerDownLeft, Backspace: Delete, Delete, Tab: ArrowRightToLine, Home: ArrowUpLeft, End: ArrowDownRight,
};

function KeyGlyph({ name, label }) {
  const Icon = (shortcutPlatform() === "darwin" ? MAC_ICONS : ARROW_ICONS)[name];
  if (!Icon) return label;
  return (
    <>
      <Icon className={`h-[13px] w-[13px] ${name === "Delete" ? "-scale-x-100" : ""}`} strokeWidth={1.9} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </>
  );
}

// The keys without their caps, for inside another control.
export function KeyGlyphs({ binding }) {
  return (
    <span className="relative inline-flex items-center gap-1">
      {keysOf(binding).map(({ key, label }) => <KeyGlyph key={key} name={key} label={label} />)}
    </span>
  );
}

export default function KeyCaps({ binding, muted = false }) {
  return (
    <span className="inline-flex items-center gap-[3px]">
      {keysOf(binding).map(({ key, label }) => (
        <span
          key={key}
          data-key-cap={key}
          className={[
            "relative inline-flex h-6 min-w-[24px] items-center justify-center rounded border px-[5px] text-[12px] font-medium leading-none",
            muted ? "border-transparent bg-app/40 text-muted2" : "border-border bg-app text-text",
          ].join(" ")}
        >
          <KeyGlyph name={key} label={label} />
        </span>
      ))}
    </span>
  );
}
