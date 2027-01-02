// A numeric facet: min + max sliders with editable value boxes.

import { useTranslation } from "react-i18next";
import Popover, { EmptyNote } from "./Popover";
import { Button, cx, SliderRow } from "../../ui";
import { setOrDelete, fmtNum } from "./filterValues";
import useFilterDraft from "./useFilterDraft";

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
// `visit`, `isAnswered`: useFilterDraft.
export default function RangePopover({ label, bounds, step, minKey, maxKey, filters, onChange, prefix = "", suffix = "", decimals = 0, emptyNote, visit, isAnswered }) {
  const { t } = useTranslation("nav");
  const { shown, hold, settle, write } = useFilterDraft({ filters, onChange, keys: [minKey, maxKey], visit, isAnswered });
  const active = shown[minKey] != null || shown[maxKey] != null;
  const spread = rangeOffers(bounds);
  const lo = Number(bounds?.min);
  const hi = Number(bounds?.max);
  const endsOf = (of) => [of[minKey] ?? lo, of[maxKey] ?? hi];
  const [vMin, vMax] = endsOf(shown);
  const disp = (v) => (Number.isFinite(Number(v)) ? `${prefix}${fmtNum(v, decimals)}${suffix}` : "…");
  const summary = `${label} ${disp(vMin)}–${disp(vMax)}`;

  const move = (ends) => hold((current) => {
    const [nmin, nmax] = ends(...endsOf(current));
    return { [minKey]: nmin <= lo ? undefined : nmin, [maxKey]: nmax >= hi ? undefined : nmax };
  });

  return (
    <Popover label={label} active={active} summary={summary} width={260} onSettle={settle}>
      {!spread && !active && <EmptyNote>{emptyNote}</EmptyNote>}
      {spread && <div className="flex flex-col gap-2.5">
        <SliderRow compact label={t("filter.min")} labelClassName="w-7 shrink-0 uppercase tracking-wider" inputClassName="w-14"
          min={lo} max={hi} step={step} value={vMin} prefix={prefix} suffix={suffix} decimals={decimals}
          onChange={(v) => move((_, max) => [Math.min(v, max), max])} onCommit={settle} />
        <SliderRow compact label={t("filter.max")} labelClassName="w-7 shrink-0 uppercase tracking-wider" inputClassName="w-14"
          min={lo} max={hi} step={step} value={vMax} prefix={prefix} suffix={suffix} decimals={decimals}
          onChange={(v) => move((min) => [min, Math.max(v, min)])} onCommit={settle} />
      </div>}
      {active && (
        <Button
          variant="ghost"
          size="xs"
          className={cx("w-full", spread && "mt-2")}
          onClick={() => write(setOrDelete(setOrDelete(shown, minKey, undefined), maxKey, undefined))}
        >
          {t("filter.reset")}
        </Button>
      )}
    </Popover>
  );
}
