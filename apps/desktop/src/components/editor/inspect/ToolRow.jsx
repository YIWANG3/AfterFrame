// A row of a panel that opens a tool (Properties' Crop and LUT, the artboard's Split): its
// name, what the tool has on now where it says, and a chevron. `onOpen` is given the button,
// for the editor to tell a press of the keys from a click (focus goes on to the tool's
// button on the rail, docs/focus-design.md).

import { ChevronRight } from "lucide-react";

export default function ToolRow({ icon: Icon = null, label, value = null, testId, onOpen }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={(event) => onOpen?.(event.currentTarget)}
      className="flex h-7 w-full items-center gap-2 rounded-md border border-border/60 bg-app px-2 text-[11px] text-text transition-colors hover:border-border hover:bg-hover"
    >
      {Icon && <Icon className="h-3.5 w-3.5 flex-none text-muted2" />}
      <span className="flex-none">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-muted2">{value}</span>
      <ChevronRight className="h-3.5 w-3.5 flex-none text-muted2" />
    </button>
  );
}
