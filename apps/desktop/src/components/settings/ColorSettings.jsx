import { useCallback, useEffect, useState } from "react";
import { Palette } from "lucide-react";
import api from "../../api";
import { RowSwitch } from "./AnalysisRow";
import { RunRow, useAnalysisRun } from "./AnalysisRun";

// Dominant colours. The missing ones are normally done when the catalog opens;
// with the switch off, or after a photo couldn't be read, by hand.
export default function ColorSettings() {
  const [auto, setAuto] = useState(true);
  const [status, setStatus] = useState(null);
  const refresh = useCallback(async () => {
    try { setStatus(await api.getColorsStatus()); } catch { setStatus(null); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(api.getPreviewSettings()).then((stored) => { if (!cancelled) setAuto(stored?.analyzeColors !== false); }).catch(() => {});
    void refresh();
    return () => { cancelled = true; };
  }, [refresh]);
  // While a run is going, keep the numbers moving.
  useEffect(() => {
    if (!status?.running) return undefined;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [status?.running, refresh]);
  const { analyzed = 0, missing = 0 } = status || {};
  const run = useAnalysisRun({
    count: status && { done: analyzed, total: analyzed + missing, job: status }, jobType: "colors", refresh,
    start: ({ force }) => api.startColorAnalysis({ force, priority: 5 }),
  });
  return (
    // Its job never looks whether it was paused (shared/jobs.mjs).
    <RunRow id="color-analysis" icon={Palette} feature="colors" run={run} pausable={false}>
      <RowSwitch feature="colors" word="auto" on={auto}
        onChange={(value) => { setAuto(value); void api.savePreviewSettings({ analyzeColors: value }); }} />
    </RunRow>
  );
}
