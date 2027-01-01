// Form field primitives — promoted from settings/SettingsPrimitives so the
// whole app (not just the Settings tabs) shares one implementation.
// SettingsPrimitives re-exports these for backwards compatibility.
//
// Every field (TextInput, Select, TextArea, NumberInput, the SliderRow's
// value box) wears the same chrome: no border, fill-2, a 1px inset ring on
// focus. One line is a pill, as the buttons beside it are, at the same three
// heights (24, 28, 32); the one of several lines (TextArea) is 12 px. Panels
// used to force this on with container CSS (index.css §8c / §10b); it lives
// here now.

import cx from "./cx";
import { pressedByKeys } from "./layers";

export const FIELD_SIZE = {
  sm: "h-6 rounded-full px-2.5 text-[11px]", // the editor's tool panels, popovers
  md: "h-7 rounded-full px-3 text-[12px]",   // Settings rows
  lg: "h-8 rounded-full px-3 text-[12px]",   // dialogs, the AI panel
};
export const FIELD_CHROME =
  "bg-[var(--fill-2)] text-text outline-none placeholder:text-muted2 focus:shadow-[inset_0_0_0_1px_var(--fill-3)] focus-within:shadow-[inset_0_0_0_1px_var(--fill-3)] disabled:opacity-50";

export function Toggle({ on, onChange, disabled, label, describedBy }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-describedby={describedBy}
      aria-checked={!!on}
      disabled={disabled}
      onClick={() => onChange?.(!on)}
      className={[
        "relative h-[18px] w-[30px] rounded-full transition-colors",
        // Off track must stay visible on a fill-coloured card: fill-3 + a faint inner ring.
        on ? "bg-accent" : "bg-[var(--fill-3)] shadow-[inset_0_0_0_0.5px_rgb(var(--text-color)/0.12)]",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
      ].join(" ")}
    >
      {/* The accent is monochrome (white in the dark theme, near-black in the
          light one), so the knob on it is accent-ink: a white knob on a white
          track all but vanished. Off, the knob stays white on the fill. */}
      <span
        className={[
          "absolute top-[2px] h-[14px] w-[14px] rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-all",
          on ? "left-[14px] bg-[rgb(var(--accent-ink))]" : "left-[2px] bg-white",
        ].join(" ")}
      />
    </button>
  );
}

// A small labelled checkbox for tool chrome (header bars, panel footers): the
// label truncates to one line and the full text is the tooltip.
export function Checkbox({ label, checked, onChange, testId, className = "" }) {
  return (
    <label
      className={[
        "flex min-w-0 cursor-pointer items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-text",
        className,
      ].join(" ")}
      title={label}
    >
      <input
        type="checkbox"
        data-testid={testId}
        className="h-3.5 w-3.5 shrink-0 accent-[rgb(var(--accent-color))]"
        checked={!!checked}
        onChange={(e) => onChange?.(e.target.checked)}
      />
      <span className="truncate">{label}</span>
    </label>
  );
}

export function TextInput({ value, onChange, type = "text", placeholder, monospace, size = "sm", leading, className = "", ...rest }) {
  const input = (
    <input
      type={type}
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
      placeholder={placeholder}
      className={cx(
        leading ? "h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted2" : cx(FIELD_SIZE[size], FIELD_CHROME),
        monospace && "font-mono",
        !leading && className,
      )}
      {...rest}
    />
  );
  if (!leading) return input;
  // An icon inside the field (a key, a magnifier): the wrapper wears the chrome, and a press
  // anywhere on it is a press on the field.
  return (
    <div
      onMouseDown={(e) => {
        if (e.target.tagName === "INPUT") return;
        e.preventDefault();
        e.currentTarget.querySelector("input").focus();
      }}
      className={cx("flex items-center gap-2", FIELD_SIZE[size], FIELD_CHROME, className)}
    >
      <span className="flex shrink-0 items-center text-muted2">{leading}</span>
      {input}
    </div>
  );
}

// A multi-line field. As tall as `rows`, with no handle to drag. The keys
// coming to one bring all of it into sight: the browser scrolls to its caret
// alone.
export function TextArea({ value, onChange, onFocus, className = "", rows = 3, ...rest }) {
  return (
    <textarea
      value={value ?? ""}
      rows={rows}
      onChange={(e) => onChange?.(e.target.value)}
      onFocus={(e) => {
        if (pressedByKeys(e.currentTarget)) e.currentTarget.scrollIntoView({ block: "nearest" });
        onFocus?.(e);
      }}
      className={cx("w-full resize-none rounded-[12px] px-3 py-2 text-[12px] leading-relaxed", FIELD_CHROME, className)}
      {...rest}
    />
  );
}

const CHEVRON = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='m6 9 6 6 6-6'/></svg>\")";

// `options`: [{ value, label }] or [{ label, options: [...] }] for groups —
// or pass <option> children for the odd conditional list.
export function Select({ value, onChange, options, size = "sm", className = "", children, ...rest }) {
  return (
    <select
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
      className={cx(FIELD_SIZE[size], FIELD_CHROME, "cursor-pointer appearance-none pr-7", className)}
      style={{ backgroundImage: CHEVRON, backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center", backgroundSize: "12px 12px" }}
      {...rest}
    >
      {children ?? options.map((opt, i) =>
        opt.options ? (
          <optgroup key={i} label={opt.label}>
            {opt.options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </optgroup>
        ) : (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ),
      )}
    </select>
  );
}

// A choice among a few (a size, a mode). `pill` (default) is lit with the
// accent; `option` is the tool panels', 24 px and filled like the fields
// there, a shade lighter when it is the one (ratios, export widths, grouping).
const CHIP_VARIANTS = {
  pill: {
    base: "inline-flex h-7 items-center rounded-full px-3 text-[11px] transition-colors",
    on: "bg-accent text-accentInk",
    off: "bg-[var(--fill-2)] text-muted hover:bg-[var(--fill-3)] hover:text-text",
  },
  option: {
    base: "inline-flex h-6 items-center rounded-full px-2.5 text-[11px] transition-colors",
    on: "bg-[var(--fill-3)] text-text",
    off: "bg-[var(--fill)] text-muted hover:bg-[var(--fill-2)] hover:text-text",
  },
};

// One that can't be chosen is dimmed and does not light up under the pointer, but still
// takes it: its `title` says why.
const dimmed = (off) => [...off.split(" ").filter((name) => !name.startsWith("hover:")), "cursor-default opacity-40"].join(" ");

export function Chip({ on, onClick, variant = "pill", disabled = false, title, children, ...rest }) {
  const v = CHIP_VARIANTS[variant];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={[v.base, on ? v.on : disabled ? dimmed(v.off) : v.off].join(" ")}
      aria-pressed={!!on}
      {...rest}
    >
      {children}
    </button>
  );
}

export const CHIP_LOOKS = Object.keys(CHIP_VARIANTS);
