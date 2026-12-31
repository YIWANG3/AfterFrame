// A toolbar's "pick one": a button, and under it the choices with a check at
// the one in force. The gallery's order and layout, the manager pages' and the
// Tags page's order, the collage picker's order.
import { useRef, useState } from "react";
import { ArrowUpDown, Check, ChevronDown } from "lucide-react";
import { Button, cx, Z } from "../ui";
import useDismiss from "../ui/useDismiss";

// `options`: [{ value, label, icon, testId }]. An option's icon takes the place
// of the check, which then goes to the end of the row. `children(button)` draws
// the button; it spreads `button` on it. `align`: the side the list hangs from.
export default function ToolbarDropdown({ value, onChange, options, align = "right", className = "", children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setOpen(false), { enabled: open, z: Z.dropdown });
  return (
    <div ref={ref} className={cx("relative", className)}>
      {children({ type: "button", "aria-expanded": open, onClick: () => setOpen((c) => !c) })}
      {open && (
        <div
          className={cx("motion-popover absolute top-full mt-1.5 min-w-[160px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay", align === "left" ? "motion-from-left left-0" : "motion-from-right right-0")}
          style={{ zIndex: Z.dropdown }}
        >
          {options.map(({ value: option, label, icon: Icon, testId }) => {
            const check = value === option && <Check className="h-3 w-3 shrink-0 text-accent" />;
            return (
              <button
                key={option}
                type="button"
                data-testid={testId}
                className={cx(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-hover",
                  value === option ? "text-text" : "text-muted",
                )}
                onClick={() => { onChange(option); setOpen(false); }}
              >
                {Icon ? <Icon className="h-4 w-4 shrink-0" /> : <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">{check}</span>}
                <span className="flex-1">{label}</span>
                {Icon && check}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// The order a page shows things in. `title` names the button. An option that is
// `directed` has an arrow or a range in its label (Imported ↓, Name A-Z), and
// the button then draws no chevron beside it.
// `shrinks`: the gallery's, as wide as its text, without a fill of its own, and
// only an icon in a narrow toolbar (index.css, .toolbar-sort); `compact`: only
// the icon, on a small screen. Both name the order in the tooltip.
export function ToolbarSortDropdown({ value, onChange, options, title, testId, shrinks = false, compact = false }) {
  const current = options.find((option) => option.value === value);
  const label = current?.label ?? title;
  return (
    <ToolbarDropdown value={value} onChange={onChange} options={options} className={cx("ml-1", compact && "compact-sort", !shrinks && "shrink-0")}>
      {(button) => (compact ? (
        <Button {...button} variant="icon" className="cursor-pointer" aria-label={title} title={label}>
          <ArrowUpDown className="h-4 w-4" />
        </Button>
      ) : (
        <button
          {...button}
          data-testid={testId}
          title={shrinks ? label : title}
          aria-label={shrinks ? label : undefined}
          className={cx("flex h-8 cursor-pointer items-center justify-center rounded-md border px-2 text-[12px] text-text transition-colors", shrinks ? "toolbar-sort border-transparent" : "w-[120px] border-border/70 bg-app hover:border-border")}
        >
          {shrinks && <ArrowUpDown className="hidden h-4 w-4" aria-hidden="true" />}
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate">{label}</span>
            {!current?.directed && <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />}
          </span>
        </button>
      ))}
    </ToolbarDropdown>
  );
}
