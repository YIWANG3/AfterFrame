// A row of a panel that opens a tool (Properties' Crop, LUT, Cut Out Subject and AI Repaint,
// the artboard's Split): its name, what the tool has on now where it says, and a chevron.
// `onOpen` is given the button, for the editor to tell a press of the keys from a click (focus
// goes on to the tool's button on the rail, docs/focus-design.md).
//
// `locked`: this build lacks the tool. As on the rail (ToolRail's LockedTab) the row stays in
// its place, greyed, its title what the tool needs (`hint`), and has no test id: it is not a
// tool the tests can open.

import { ChevronRight } from "lucide-react";

export default function ToolRow({ icon: Icon = null, label, value = null, testId, onOpen, locked = false, hint }) {
  return (
    <button
      type="button"
      data-testid={locked ? undefined : testId}
      aria-disabled={locked || undefined}
      title={locked ? hint : undefined}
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
