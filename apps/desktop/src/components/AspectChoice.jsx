// The choice of a ratio, the same wherever there is one (crop, artboard, split, collage, AI
// Repaint): every ratio there is, side by side, each to press; and, where any other will do, two
// fields for it under them (RatioInputs).

import { useEffect, useRef, useState } from "react";
import { Chip } from "../ui";

/** The ratios, in the order they are always in: a square, then each upright and lying. */
export const ASPECTS = Object.freeze(["1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"]);

/** These ratios in that order, the ones it does not know after them. */
export const inOrder = (keys) => [...ASPECTS.filter((key) => keys.includes(key)), ...keys.filter((key) => !ASPECTS.includes(key))];

/**
 * @param {object} props
 *   options: [{ key, label }], `label` the key's own words where it has none; value: the key of
 *     the one there is, or null
 *   onPick(key); label: what it is, for who cannot see it
 */
export default function AspectChoice({ options, value = null, onPick, label, disabled = false }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1" data-aspect-choice="true">
      {options.map(({ key, label: words = key }) => (
        <Chip key={key} variant="option" on={key === value} disabled={disabled} aria-pressed={key === value} data-aspect={key} onClick={() => onPick(key)}>
          {words}
        </Chip>
      ))}
    </div>
  );
}

const asDraft = (value) => ({ width: value ? String(value.width) : "", height: value ? String(value.height) : "" });
const ratioOf = ({ width, height }) => Number(width) / Number(height);

/**
 * Any other ratio, as two numbers: put on as soon as both are typed.
 * @param {object} props
 *   value: { width, height }, or null: the ratio there is, is one of the others
 *   isOn: whether that one is on; isValid({ width, height }); onCommit({ width, height })
 *   labels: { width, height }; testId: the start of the fields' ids
 */
export function RatioInputs({ value, isOn = false, isValid, onCommit, labels, min = 1, max, testId }) {
  const [draft, setDraft] = useState(() => asDraft(value));
  const rootRef = useRef(null);
  // As it is by now, but not under the hand that types it.
  useEffect(() => {
    if (!rootRef.current?.contains(document.activeElement)) setDraft(asDraft(value));
  }, [value?.width, value?.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (side, placeholder) => (
    <input
      type="number"
      min={min}
      max={max}
      step="any"
      placeholder={placeholder}
      value={draft[side]}
      aria-label={labels[side]}
      data-testid={testId && `${testId}-${side}`}
      onChange={(event) => {
        const next = { ...draft, [side]: event.target.value };
        setDraft(next);
        const typed = { width: Number(next.width), height: Number(next.height) };
        if (isValid(typed)) onCommit(typed);
      }}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
      className={`ratio-input w-14 px-2 text-center text-[11px] tabular-nums ${isOn ? "text-accent" : "text-text"}`}
    />
  );
  return (
    <div
      ref={rootRef}
      className="mt-1.5 flex items-center gap-1.5"
      // Left as typed (6:8), but not half typed.
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (!value || !(Math.abs(ratioOf(draft) - ratioOf(value)) < 0.0005)) setDraft(asDraft(value));
      }}
    >
      {field("width", "3")}
      <span className="text-[11px] text-muted2">:</span>
      {field("height", "4")}
    </div>
  );
}
