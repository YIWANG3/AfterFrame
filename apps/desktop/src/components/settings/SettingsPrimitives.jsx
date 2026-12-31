// Small shared building blocks for Settings tabs. Mirrors the mockup

import { AlertCircle } from "lucide-react";
import { Button, cx } from "../../ui";

// Field primitives now live in src/ui — re-exported here so existing
// settings-tab imports keep working unchanged.
export { Toggle, TextInput, NumberInput, Select, Chip } from "../../ui";
// language: surface section groups with optional sub-caption, FieldRow with
// label + hint + right-side control.

export function Group({ title, subtitle, badge, scope, children }) {
  return (
    <section className="mb-4 overflow-hidden rounded-lg bg-panel last:mb-0">
      {(title || subtitle) && (
        <header className="px-4 pb-2 pt-3.5">
          {title && (
            <div className="flex items-center justify-between gap-3 text-[13px] font-semibold text-text">
              <span className="flex min-w-0 items-center gap-2">
                <span>{title}</span>
                {badge && (
                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    {badge}
                  </span>
                )}
              </span>
              {scope && (
                <span className="shrink-0 rounded-full bg-[var(--fill-2)] px-2 py-0.5 text-[10px] font-medium text-muted">
                  {scope}
                </span>
              )}
            </div>
          )}
          {subtitle && (
            <div className="mt-1 text-[11px] leading-snug text-muted2">{subtitle}</div>
          )}
        </header>
      )}
      <div className="px-4">{children}</div>
    </section>
  );
}

// Other props (data-* attributes for tests) land on the row itself, so a row
// never needs a wrapper that would make it its parent's last child.
export function FieldRow({ label, hint, children, stack = false, ...rest }) {
  if (stack) {
    return (
      <div {...rest} className="border-b border-border/50 py-3 last:border-b-0">
        {(label || hint) && (
          <div className="mb-2">
            {label && <div className="text-[12px] text-text">{label}</div>}
            {hint && <div className="mt-1 text-[11px] leading-snug text-muted2">{hint}</div>}
          </div>
        )}
        {children}
      </div>
    );
  }
  return (
    <div {...rest} className="flex items-center justify-between gap-4 border-b border-border/50 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 self-center">
        {label && <div className="text-[12px] text-text">{label}</div>}
        {hint && <div className="mt-1 text-[11px] leading-snug text-muted2">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center self-center gap-2">{children}</div>
    </div>
  );
}

export function ActiveRadio({ active, onClick, title }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={title}
      title={title}
      onClick={onClick}
      className={[
        "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
        active ? "border-accent" : "border-muted2 hover:border-text",
      ].join(" ")}
    >
      {active && <span className="h-2 w-2 rounded-full bg-accent" />}
    </button>
  );
}

export function IconActionButton({ onClick, title, children, danger = false, disabled = false }) {
  return (
    <Button
      variant="icon"
      size="sm"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      className={cx("shrink-0 [&>svg]:h-4 [&>svg]:w-4", danger && "enabled:hover:bg-error/15 enabled:hover:text-error")}
    >
      {children}
    </Button>
  );
}

export function PrimaryButton(props) {
  return <Button variant="primary" size="sm" {...props} />;
}

// What a row does, at the end of it. All of them are filled, with an icon or
// without: that tells them from the status text in the same column.
export function SecondaryButton({ icon: Icon, className, children, ...rest }) {
  return (
    <Button size="sm" className={cx("gap-1.5", className)} {...rest}>
      {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
      {children}
    </Button>
  );
}

export function Callout({ children, tone = "info" }) {
  // Plain card for both tones (the coloured left bar read as a warning even for info).
  const toneClass = tone === "info" ? "bg-[var(--fill)] text-text" : "bg-warn/10 text-text";
  return (
    <div className={[
      "rounded-[8px] px-3 py-2.5 text-[11px] leading-relaxed",
      toneClass,
    ].join(" ")}>
      {children}
    </div>
  );
}

// Shown inside the group whose action failed, so it's in view next to the
// button that was clicked.
export function ErrorNote({ message }) {
  return (
    <div role="alert" className="mb-3 flex gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-rose-500">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{message}
    </div>
  );
}
