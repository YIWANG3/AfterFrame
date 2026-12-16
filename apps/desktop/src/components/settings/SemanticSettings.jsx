import { useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../../api";
import useSemanticStatus from "../../hooks/useSemanticStatus";
import { FieldRow, Group, SecondaryButton } from "./SettingsPrimitives";

const refresh = () => window.dispatchEvent(new Event("semantic:changed"));

export default function SemanticSettings({ catalogPath }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  const info = useSemanticStatus(catalogPath, true);
  const [pending, setPending] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState("");
  if (!info) return null;
  const { installed, available, present, progress, indexed, total, stored, job } = info;
  const busy = pending || progress != null;

  async function run(action) {
    if (["remove", "clear"].includes(action) && confirm !== action) {
      setConfirm(action);
      return;
    }
    setConfirm(null);
    setError("");
    setPending(action);
    const timer = ["download", "import"].includes(action) ? setInterval(refresh, 1000) : null;
    try {
      const result = await api.semanticAction({ catalogPath, action });
      if (action === "index" && result?.jobId) {
        window.dispatchEvent(new CustomEvent("semantic:started", { detail: result }));
      }
    } catch (err) {
      setError(err.spaceError ? err.message : t(["download", "import"].includes(action) ? "installError" : "error"));
    } finally {
      clearInterval(timer);
      setPending(null);
      refresh();
    }
  }
  return (
    <Group title={t("title")} subtitle={t("subtitle")}>
      <FieldRow stack data-testid="semantic-model" label={t(installed ? "installed" : "model")}
        hint={t(!available ? "unavailable" : present ? (installed ? "installedHint" : "incomplete") : "sourceHint")}>
        <div className="flex flex-wrap items-center gap-2">
          {progress != null ? (
            <>
              <progress className="h-1.5 w-40 accent-current" max={1} value={progress} aria-label={t("download")} />
              <span className="text-xs tabular-nums text-muted">{Math.floor(progress * 100)}%</span>
              <SecondaryButton onClick={() => api.semanticAction({ action: "cancel", catalogPath })
                .then(refresh).catch(() => setError(t("error")))}>{t("cancel")}</SecondaryButton>
            </>
          ) : present ? (
            <SecondaryButton disabled={!!busy || job?.active} onClick={() => run("remove")}>{t("remove")}</SecondaryButton>
          ) : available ? (
            <>
              <SecondaryButton disabled={!!busy} onClick={() => run("download")}>{t("download")}</SecondaryButton>
              <SecondaryButton disabled={!!busy} onClick={() => run("import")}>{t("import")}</SecondaryButton>
            </>
          ) : null}
          {available && <button type="button" className="text-[11px] text-accent hover:underline" disabled={!!busy}
            onClick={() => run("source")}>{t("source")}</button>}
        </div>
      </FieldRow>
      {(stored > 0 || installed) && (
        <FieldRow stack data-testid="semantic-index" label={t("count", { indexed, total })}
          hint={t(job?.active ? "running" : job?.status === "failed" ? "failed" : "indexHint")}>
          <div className="flex flex-wrap items-center gap-2">
            {available && installed && <SecondaryButton disabled={!!busy || job?.active || indexed >= total} onClick={() => run("index")}>
              {t(indexed ? "update" : "index")}
            </SecondaryButton>}
            {stored > 0 && <SecondaryButton disabled={!!busy || job?.active} onClick={() => run("clear")}>{t("clear")}</SecondaryButton>}
          </div>
        </FieldRow>
      )}
      {confirm && (
        <FieldRow stack label={t(confirm === "clear" ? "confirmClear" : "confirmRemove")}>
          <div className="flex gap-2">
            <SecondaryButton onClick={() => setConfirm(null)}>{t("cancel")}</SecondaryButton>
            <SecondaryButton disabled={!!busy || job?.active} onClick={() => run(confirm)}>{t("confirm")}</SecondaryButton>
          </div>
        </FieldRow>
      )}
      {error && <p role="alert" className="py-2 text-xs text-rose-500">{error}</p>}
    </Group>
  );
}
