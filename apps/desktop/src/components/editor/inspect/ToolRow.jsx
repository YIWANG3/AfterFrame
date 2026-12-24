// A row of a panel that opens a page over it, or Crop or Split (Properties' Crop, LUT, Cut Out
// Subject and AI Repaint, the artboard's Split, the stickers page's handwriting): its name,
// what is on now where it says, and a chevron. `onOpen` is given the button, for the editor to
// tell a press of the keys from a click and to give it the focus back (docs/focus-design.md).
//
// `locked`: it can't be opened, and stays in its place, greyed. Without a `hint` it can't yet:
// the edit has not begun. With one this build lacks it: the hint, what it takes, is the row's
// title, and there is no test id, as it is not one the tests can open.

import { ChevronRight } from "lucide-react";

export default function ToolRow({ icon: Icon = null, label, value = null, testId, onOpen, locked = false, hint }) {
  const lacks = locked ? hint : undefined;
  return (
    <button
      type="button"
      data-testid={lacks ? undefined : testId}
      aria-disabled={locked || undefined}
      title={lacks}
      onClick={(event) => {
        if (!locked) onOpen?.(event.currentTarget);
      }}
      className={[
        "flex h-7 w-full items-center gap-2 rounded-md border px-2 text-[11px] transition-colors",
        // Not of bg-app where it is locked: the skin lights those and writes them in the
        // text's colour (index.css, 11b).
        locked ? "cursor-default border-transparent bg-[var(--fill)] font-medium text-muted2/60"
          : "border-border/60 bg-app text-text hover:border-border hover:bg-hover",
      ].join(" ")}
    >
      {Icon && <Icon className="h-3.5 w-3.5 flex-none text-muted2" />}
      <span className="flex-none">{label}</span>
      <span className={`min-w-0 flex-1 truncate text-right ${locked ? "" : "text-muted2"}`}>{value}</span>
      <ChevronRight className={`h-3.5 w-3.5 flex-none ${locked ? "" : "text-muted2"}`} />
    </button>
  );
}
