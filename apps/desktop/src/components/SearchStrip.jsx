// Above the grid while it shows a search: the conditions read out of the text
// (a click takes one off again), the photos that come less close, and the same
// search in the whole library. Or that the text could not be read.
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "../ui";

export function Conditions({ conditions, disabled, onDrop }) {
  const { t } = useTranslation("nav");
  return conditions.length > 0 && (
    <span className="flex min-w-0 flex-wrap gap-1">
      {conditions.map(({ kind, label }) => (
        <button key={kind + label} type="button" data-search-condition={kind} disabled={disabled} onClick={() => onDrop({ kind, label })}
          aria-label={t("search.dropCondition", { label })} title={t("search.dropCondition", { label })}
          className="group inline-flex h-6 min-w-0 max-w-full items-center gap-1 rounded-full bg-accent/15 px-2 text-[11px] text-text">
          <span className="min-w-0 truncate">{label}</span>
          <X aria-hidden="true" className="h-3 w-3 shrink-0 opacity-50 group-hover:opacity-100" />
        </button>
      ))}
    </span>
  );
}

// What couldn't be read, and the way to try again: the text itself, or the
// photos that came since.
export function SearchTrouble({ found, pending, onRetry }) {
  const { t } = useTranslation("nav");
  return (found.failed || found.stale) && (
    <span role="status" data-testid={found.failed ? "search-failed" : "search-stale"} className="flex items-center gap-2 text-muted">
      {t(found.failed ? "search.failed" : "search.stale")}
      <Button size="sm" disabled={pending} onClick={onRetry}>{t("search.retry")}</Button>
    </span>
  );
}

// `pending`: another text is being read, and this belongs to the last one.
export default function SearchStrip({ found, pending, prepared, onDrop, onShowWeaker, onSearchAll, onRetry }) {
  const { t } = useTranslation("nav");
  const weaker = found.showWeaker ? 0 : found.weaker.length;
  if (!found.failed && !found.stale && !found.conditions.length && !weaker && !prepared && !onSearchAll) return null;
  return (
    <div data-testid="search-strip" className="mb-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[12px]">
      <SearchTrouble found={found} pending={pending} onRetry={onRetry} />
      <Conditions conditions={found.conditions} disabled={pending} onDrop={onDrop} />
      {prepared && <span data-testid="search-prepared" className="tabular-nums text-muted2">{t("search.prepared", prepared)}</span>}
      <span className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
        {weaker > 0 && (
          <Button size="sm" variant="ghost" data-testid="search-weaker" disabled={pending} onClick={onShowWeaker}>{t("search.showWeaker", { count: weaker })}</Button>
        )}
        {onSearchAll && <Button size="sm" variant="ghost" data-testid="search-everywhere" onClick={onSearchAll}>{t("gallery.searchAll")}</Button>}
      </span>
    </div>
  );
}
