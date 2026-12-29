import { useCallback, useEffect, useRef, useState } from "react";
import api from "../api";

// Settings ▸ Photo Analysis: photos done and to do per analysis, with its
// latest job. Asked while the page is open, and again and again only while
// one of them is at work.
export default function useAnalysisStatus(catalogPath) {
  const [status, setStatus] = useState(null);
  const refreshRef = useRef(async () => {});
  useEffect(() => {
    if (!catalogPath || !api.has("getAnalysisStatus")) return undefined;
    let generation = 0;
    let timer;
    async function refresh() {
      clearTimeout(timer);
      const request = ++generation;
      const next = await api.getAnalysisStatus().catch(() => null);
      if (request !== generation) return;
      setStatus(next?.catalogPath === catalogPath ? next : { catalogPath, failed: true });
      const jobs = [next?.people?.job, next?.text?.job, next?.visual?.job];
      if (jobs.some((job) => job?.active)) timer = setTimeout(refresh, jobs.some((job) => job?.running) ? 1500 : 3000);
    }
    refreshRef.current = refresh;
    const events = ["analysis:changed", "pet-model:changed"];
    for (const event of events) window.addEventListener(event, refresh);
    void refresh();
    return () => {
      generation++;
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, [catalogPath]);
  const refresh = useCallback(() => refreshRef.current(), []);
  return { status: status?.catalogPath === catalogPath ? status : null, refresh };
}
