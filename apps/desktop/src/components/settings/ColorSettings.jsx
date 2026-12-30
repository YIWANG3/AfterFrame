import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Palette, RefreshCw } from "lucide-react";
import api from "../../api";
import { FieldRow, Group, SecondaryButton, Toggle } from "./SettingsPrimitives";

// Dominant colours: how many photos have them, and the two ways to run the
// job by hand — the missing ones (normally done on open), or every photo
// again (after the extraction changed).
function ColorAnalysisRow() {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState(null);
  const refresh = useCallback(async () => {
    try { setStatus(await api.getColorsStatus()); } catch { setStatus(null); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  // While a run is going, keep the numbers moving.
  useEffect(() => {
    if (!status?.running) return undefined;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [status?.running, refresh]);
  const start = async (force) => {
    const started = await api.startColorAnalysis({ force, priority: 5 });
    window.dispatchEvent(new CustomEvent("colors:started", { detail: started }));
    await refresh();
  };
  const total = (status?.analyzed || 0) + (status?.missing || 0);
  const hint = status?.running
    ? t("library.colorsRunning")
    : t("library.colorsHint", { analyzed: status?.analyzed || 0, missing: status?.missing || 0 });
  return (
    <FieldRow label={t("library.colors")} hint={hint}>
      <SecondaryButton onClick={() => start(false)} disabled={!status || status.running || !(status.missing > 0 || status.stale)}>
        <span className="inline-flex items-center gap-1.5"><Palette className="h-4 w-4" />{t("library.colorsAnalyzeMissing")}</span>
      </SecondaryButton>
      <SecondaryButton icon={RefreshCw} onClick={() => start(true)} disabled={!status || status.running || total === 0}>
        {t("library.colorsReanalyze")}
      </SecondaryButton>
    </FieldRow>
  );
}

export default function ColorSettings() {
  const { t } = useTranslation("settings");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(api.getPreviewSettings()).then((stored) => { if (!cancelled) setAuto(stored?.analyzeColors !== false); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const change = (value) => {
    setAuto(value);
    void api.savePreviewSettings({ analyzeColors: value });
  };
  return (
    <Group title={t("analysis.colors")}>
      <FieldRow label={t("library.colorsAuto")} hint={t("library.colorsAutoHint")}>
        <Toggle on={auto} onChange={change} />
      </FieldRow>
      <ColorAnalysisRow />
    </Group>
  );
}
