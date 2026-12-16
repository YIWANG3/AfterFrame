import { Copy, ScanText, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import api from "../../api";
import { formatBytes } from "../../utils/format";
import { Section } from "./InspectorPrimitives";

export default function LocalTextSection({ detail, onRead, onClear, busy, pushToast }) {
  const { t } = useTranslation("nav", { keyPrefix: "ocr" });
  const record = detail.local_ocr;
  const stale = record && (record.stale || detail.source_changed);
  const text = !stale && record?.text;
  const action = "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-text hover:bg-hover disabled:opacity-50";

  async function copy() {
    try {
      await api.copyText(text);
      pushToast?.({ title: t("copied"), ttl: 2200 });
    } catch {
      pushToast?.({ title: t("copyFailed"), tone: "error" });
    }
  }

  return (
    <Section title={t("title")}>
      <div className="space-y-2 pt-1" data-testid="local-text-section">
        {text ? (
          <div className="max-h-48 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-app px-2.5 py-2 text-[12px] leading-relaxed text-text"
            data-testid="local-text-value">{text}</div>
        ) : (
          <p className="text-[11px] leading-relaxed text-muted">
            {t(stale ? "stale" : record ? "empty" : "hint")}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {text && <button type="button" className={action} onClick={copy}><Copy size={13} />{t("copy")}</button>}
          {onRead && (
            <button type="button" disabled={busy} className={action} data-testid="local-text-read"
              onClick={() => onRead({ assetIds: [detail.asset_id], force: !!record })}>
              <ScanText size={14} />{t(record ? "again" : "read")}
            </button>
          )}
          {record && <button type="button" aria-label={t("clear")} title={t("clear")} disabled={busy}
            className={action + " ml-auto text-muted"} onClick={() => onClear(detail.asset_id)}><Trash2 size={13} /></button>}
        </div>
        {busy && <p className="text-[11px] leading-relaxed text-muted">{t("locked")}</p>}
        {record && <div className="text-[10px] leading-normal text-muted2">
          {[t("source"), record.engine, formatBytes(record.bytes)].filter(Boolean).join(" · ")}
        </div>}
      </div>
    </Section>
  );
}
