// A row of a panel that opens something else (a text's handwriting): its name, what
// is on now where it says, and a chevron. `onOpen` is given the button, for the editor to tell a
// press of the keys from a click and to give it the focus back (docs/focus-design.md).
//
// `locked`: it can't be opened, and stays in its place, greyed. Without a `hint` it can't yet.
// With one this build lacks it: the hint, what it takes, is the row's title, and there is no
// test id, as it is not one the tests can open.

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
        "flex h-7 w-full items-center gap-2 rounded-full px-2.5 text-[11px] transition-colors",
        locked ? "cursor-default bg-[var(--fill)] font-medium text-muted2/60"
          : "bg-[var(--fill-2)] text-text hover:bg-[var(--fill-3)]",
      ].join(" ")}
    >
      {Icon && <Icon className="h-4 w-4 flex-none text-muted2" />}
      <span className="flex-none">{label}</span>
      <span className={`min-w-0 flex-1 truncate text-right ${locked ? "" : "text-muted2"}`}>{value}</span>
      <ChevronRight className={`h-4 w-4 flex-none ${locked ? "" : "text-muted2"}`} />
    </button>
  );
}
