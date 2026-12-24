import { useRef, useState } from "react";
import cx from "./cx";
import NumberInput, { formatNumber } from "./NumberInput";

// The app's one slider: a range with its label and value. Every tool panel
// used to draw its own (the text panel, the LUT strength, the crop zoom, the
// collage spacing fields, the filter bar's facet ranges); they all go
// through here now, so the track, thumb, label and value box match.
//
// `layout` "inline" puts label, range and value on one row (the editor's
// panels); "stacked" puts the label and value on a header row with the range
// full-width below (the collage panel). `valueMode` "input" shows the typed /
// scrubbed NumberInput, "text" a read-only figure, "none" nothing — a bare
// range for callers that frame the value themselves.
//
// `onCommit(value)` fires when a drag or key press that moved the range ends and when
// the number field commits — one history entry per gesture. A press or a key that moved
// nothing (the Tab that comes to it) gives none: the range can stand on the value rounded
// to its step, which would be written in the value's place. `resetValue`
// snaps the value back on a double-click of the track. `inputMin` / `inputMax`
// let the typed value go past the range (the collage spacing field takes any
// whole number up to a cap; the slider covers the useful part). `holdRange` is
// for a range whose ends reach as far as the value (the sticker's size): they
// stay where they were while the range is pressed, or they would come in under
// the pointer and the value would not follow it. `mixed` is for one row over
// several things whose values differ: the word the empty number field says in
// their place, `value` null and the range at its lower end; what is moved or
// typed is all of theirs.
export function SliderRow({
  label, min, max, step = 1, value, onChange, onCommit,
  suffix, prefix, decimals, format,
  layout = "inline", valueMode = "input", compact, className, resetValue,
  inputMin, inputMax, holdRange, mixed, inputClassName, labelClassName,
  testId, inputTestId, ariaLabel,
}) {
  const [held, setHeld] = useState(null); // the range's ends when the press began
  const lo = Math.min(min, held?.min ?? min);
  const hi = Math.max(max, held?.max ?? max);
  const rangeValue = Math.min(hi, Math.max(lo, Number.isFinite(value) ? value : lo));
  const isMoved = useRef(false); // since the last commit
  const commitRange = (e) => {
    if (!isMoved.current) return;
    isMoved.current = false;
    onCommit?.(Number(e.currentTarget.value));
  };
  const name = ariaLabel ?? (typeof label === "string" ? label : undefined);
  const range = (
    <input
      type="range" min={lo} max={hi} step={step} value={rangeValue}
      onChange={(e) => { isMoved.current = true; onChange(Number(e.target.value)); }}
      onPointerDown={holdRange ? () => setHeld({ min, max }) : undefined}
      onPointerUp={(e) => { setHeld(null); commitRange(e); }}
      onBlur={() => setHeld(null)}
      onKeyUp={commitRange}
      // Opt-in: double-click the track to snap back to a default value.
      onDoubleClick={resetValue != null ? () => { onChange(resetValue); onCommit?.(resetValue); } : undefined}
      className={layout === "stacked" ? "mt-1 w-full" : "min-w-0 flex-1"}
      data-testid={testId}
      aria-label={name}
      aria-valuetext={mixed}
    />
  );

  const stacked = layout === "stacked";
  const valueText = format ? format(value) : `${formatNumber(value, decimals)}${suffix ?? ""}`;
  const valueEl = valueMode === "input" ? (
    <>
      <NumberInput
        drag
        value={value}
        min={inputMin ?? min} max={inputMax ?? max} step={step}
        decimals={decimals} prefix={prefix} placeholder={mixed}
        onChange={onChange} onCommit={onCommit}
        className={inputClassName ?? "w-11"}
        testId={inputTestId} ariaLabel={name}
      />
      {suffix && <span className={cx(stacked ? "text-[11px]" : "text-[10px]", "text-muted2")}>{suffix}</span>}
    </>
  ) : valueMode === "text" ? (
    <span className={cx("tabular-nums", stacked ? "text-[11px] text-muted2" : "min-w-[36px] text-right text-[11px] text-text")}>{valueText}</span>
  ) : null;

  if (stacked) {
    return (
      <div className={className}>
        <div className="flex items-center justify-between">
          <label className={cx("text-[11px] text-muted", labelClassName)}>{label}</label>
          {valueEl && <div className="flex items-center gap-1">{valueEl}</div>}
        </div>
        {range}
      </div>
    );
  }
  return (
    <div className={cx("flex items-center gap-2", compact ? "" : "mt-2", className)}>
      {label && <label className={cx("text-[10px] text-muted2", labelClassName ?? "min-w-[48px]")}>{label}</label>}
      {range}
      {valueEl}
    </div>
  );
}
