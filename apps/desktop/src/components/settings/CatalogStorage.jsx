import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HardDrive, RotateCw } from "lucide-react";
import api from "../../api";
import { formatBytes } from "../../utils/format";
import { SecondaryButton } from "./SettingsPrimitives";

const sections = [
  ["thumbnails", "bg-sky-500"], ["hd", "bg-teal-500"],
  ["database", "bg-violet-400"], ["other", "bg-zinc-400"],
];

export default function CatalogStorage({ catalogPath }) {
  const { t } = useTranslation("settings", { keyPrefix: "library.storage" });
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const bytes = (size) => formatBytes(size) || t("zero");
  const total = snapshot && sections.reduce((sum, [key]) => sum + snapshot.catalog[key], 0);

  async function calculate() {
    setBusy(true);
    setFailed(false);
    try {
      const result = await api.catalogStorage();
      if (result?.catalogPath !== catalogPath) throw new Error("Catalog unavailable");
      setSnapshot(result);
    } catch {
      setSnapshot(null);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function row(key, size, color) {
    return (
      <div key={key} className="flex items-center gap-2 text-[11px]" data-storage-part={key}>
        <dt className="flex min-w-0 flex-1 items-center gap-2 text-muted">
          {color && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${color}`} />}
          {t(key)}
        </dt>
        <dd className="shrink-0 tabular-nums text-text">{bytes(size)}</dd>
      </div>
    );
  }

  return (
    <div className="border-b border-border/50 py-3" data-testid="catalog-storage" aria-busy={busy}>
      <div className="settings-actions flex items-center justify-between gap-3">
        <div className="min-w-0 text-[12px] text-text">
          {t("title")}
          {snapshot && <span className="ml-2 font-semibold tabular-nums" data-testid="catalog-size">{bytes(total)}</span>}
        </div>
        <SecondaryButton icon={snapshot ? RotateCw : HardDrive} onClick={calculate} disabled={busy}>
          {busy ? t("busy") : snapshot ? t("refresh") : t("calculate")}
        </SecondaryButton>
      </div>
      <div role="status" className="mt-1 text-[11px] leading-snug text-muted2">
        {failed ? t("error") : snapshot?.partial ? t("partial") : t("hint")}
      </div>
      {snapshot && (
        <>
          {total > 0 && (
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-hover" aria-hidden="true">
              {sections.map(([key, color]) => (
                <span key={key} className={color} style={{ width: `${100 * snapshot.catalog[key] / total}%` }} />
              ))}
            </div>
          )}
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {sections.map(([key, color]) => row(key, snapshot.catalog[key], color))}
          </dl>
          <div className="mb-1.5 mt-4 text-[11px] font-medium text-text">{t("shared")}</div>
          <dl className="grid gap-1.5">
            {row("cache", snapshot.shared.cache)}
            {row("models", snapshot.shared.models)}
          </dl>
        </>
      )}
    </div>
  );
}
