import cx from "./cx";

// The app's button vocabulary: a look (`variant`) at a size.
//
//  primary    accent-filled call to action, at most one in a group
//  secondary  neutral fill: the other actions, Cancel
//  ghost      no fill, hover reveals; not in a row with filled ones
//  tint       accent-tinted text button (the editor's Save, the collage's
//             Export, the dev notice's Restart)
//  icon       round icon-only (toolbar style)
//  iconFilled the same with the neutral fill, beside a field that has it
//  danger     destructive, tinted red (delete)
//  destroy    destructive, filled: the answer that does it, in a confirm dialog
//
//  md         h-8, 12px text — the app's default
//  sm         h-7, 11px text — the editor and collage headers, Settings' rows
//  xs         h-6 — a modal's close cross, the editor's panels
//
// `on` lights a toggle (a layout, a filter), whatever its variant.
//
// Every button is a pill and none has a line around it, wherever it stands;
// fields.jsx draws the one-line fields the same way at the same heights.
//
// One at work that says so in its own words has `aria-busy` as well as
// `disabled`, and stays readable.
//
// The size is a prop, not a className override: Tailwind orders arbitrary
// values alphabetically, so `h-7 text-[11px]` appended to the md classes
// loses to them.
const LOOKS = {
  primary: "bg-[rgb(var(--accent-color))] font-medium text-accentInk enabled:hover:brightness-110 aria-disabled:hover:brightness-100",
  secondary: "bg-[var(--fill-2)] font-medium text-text enabled:hover:bg-[var(--fill-3)] aria-disabled:hover:bg-[var(--fill-2)]",
  ghost: "text-muted2 hover:bg-hover hover:text-text disabled:hover:bg-transparent",
  tint: "gap-1.5 bg-accent/10 font-medium text-accent enabled:hover:bg-accent/[0.18] disabled:opacity-60",
  icon: "text-muted hover:bg-hover hover:text-text disabled:hover:bg-transparent aria-disabled:hover:bg-transparent",
  iconFilled: "bg-[var(--fill-2)] text-text enabled:hover:bg-[var(--fill-3)]",
  danger: "bg-red-500/[0.14] font-medium text-[rgb(var(--danger-text))] enabled:hover:bg-red-500/[0.22]",
  destroy: "bg-red-600 font-medium text-white enabled:hover:bg-red-500",
};

const SIZES = {
  md: { text: "h-8 px-3.5 py-0 text-[12px]", ghost: "h-8 px-2.5 py-0 text-[12px]", icon: "h-8 w-8" },
  sm: { text: "h-7 px-3 py-0 text-[11px]", ghost: "h-7 px-2.5 py-0 text-[11px]", icon: "h-7 w-7" },
  xs: { text: "h-6 px-2.5 py-0 text-[11px]", ghost: "h-6 px-2 py-0 text-[11px]", icon: "h-6 w-6" },
};

function sizeClasses(variant, size) {
  const s = SIZES[size] ?? SIZES.md;
  if (variant === "icon" || variant === "iconFilled") return s.icon;
  if (variant === "ghost") return s.ghost;
  return s.text;
}

export default function Button({ variant = "secondary", size = "md", on = false, className = "", type = "button", children, ...rest }) {
  return (
    <button
      type={type}
      className={cx("inline-flex items-center justify-center rounded-full transition-colors disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 aria-busy:!opacity-70", sizeClasses(variant, size), on ? "bg-[var(--fill-2)] text-text" : LOOKS[variant], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

// The looks and the sizes there are: the design system page draws every one.
export const BUTTON_VARIANTS = Object.keys(LOOKS);
export const BUTTON_SIZES = Object.keys(SIZES);
