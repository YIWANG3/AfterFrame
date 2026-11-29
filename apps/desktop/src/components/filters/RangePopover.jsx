// A numeric facet: min + max sliders with editable value boxes.

import { useTranslation } from "react-i18next";
import Popover, { EmptyNote } from "./Popover";
import { SliderRow } from "../../ui";
import { setOrDelete, fmtNum } from "./filterValues";

// Whether the photos in view spread over a range the sliders can cover: some
// value, and more than one.
export const rangeOffers = (bounds) => {
  const lo = Number(bounds?.min);
  const hi = Number(bounds?.max);
  return Number.isFinite(lo) && Number.isFinite(hi) && hi > lo;
};

// Min + Max sliders for a numeric facet. A value at a bound clears that side.
// Without a range in view there is nothing to slide: filtering (a smart
// collection's ISO rule over photos all shot at one ISO), the chip offers
// only Reset, so what narrows the grid can be seen and undone.
// Ticked on the bar but idle, it opens on `emptyNote` alone.
export default function RangePopover({ label, bounds, step, minKey, maxKey, filters, onChange, prefix = "", suffix = "", decimals = 0, emptyNote }) {
  const { t } = useTranslation("nav");
  const active = filters[minKey] != null || filters[maxKey] != null;
  const spread = rangeOffers(bounds);
  const lo = Number(bounds?.min);
  const hi = Number(bounds?.max);
  const vMin = filters[minKey] ?? lo;
  const vMax = filters[maxKey] ?? hi;
  const disp = (v) => (Number.isFinite(Number(v)) ? `${prefix}${fmtNum(v, decimals)}${suffix}` : "…");
  const summary = `${label} ${disp(vMin)}–${disp(vMax)}`;

  function emit(nmin, nmax) {
    let next = setOrDelete(filters, minKey, nmin <= lo ? undefined : nmin);
    next = setOrDelete(next, maxKey, nmax >= hi ? undefined : nmax);
    onChange(next);
  }

  return (
    <Popover label={label} active={active} summary={summary} width={260}>
      {!spread && !active && <EmptyNote>{emptyNote}</EmptyNote>}
      {spread && <div className="flex flex-col gap-2.5">
        <SliderRow compact label={t("filter.min")} labelClassName="w-7 shrink-0 uppercase tracking-wider" inputClassName="w-14"
          min={lo} max={hi} step={step} value={vMin} prefix={prefix} suffix={suffix} decimals={decimals}
          onChange={(v) => emit(Math.min(v, vMax), vMax)} />
        <SliderRow compact label={t("filter.max")} labelClassName="w-7 shrink-0 uppercase tracking-wider" inputClassName="w-14"
          min={lo} max={hi} step={step} value={vMax} prefix={prefix} suffix={suffix} decimals={decimals}
          onChange={(v) => emit(vMin, Math.max(v, vMin))} />
      </div>}
      {active && (
        <button
          type="button"
          className={`${spread ? "mt-2 " : ""}w-full rounded-md py-1 text-[11px] text-muted2 hover:bg-hover hover:text-text`}
          onClick={() => onChange(setOrDelete(setOrDelete(filters, minKey, undefined), maxKey, undefined))}
        >
          {t("filter.reset")}
        </button>
      )}
    </Popover>
  );
}
