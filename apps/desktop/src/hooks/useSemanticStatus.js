import { useEffect, useState } from "react";
import api from "../api";

// Only open dialogs request counts. The toolbar needs neither a catalog scan
// nor a running model to know whether to offer visual descriptions.
export default function useSemanticStatus(catalogPath, counts = false) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!catalogPath || !api.has("semanticStatus")) return undefined;
    let generation = 0;
    let timer;
    async function refresh() {
      clearTimeout(timer);
      const request = ++generation;
      const info = await api.semanticStatus(counts).catch(() => null);
      if (request !== generation) return;
      setStatus(info?.catalogPath === catalogPath ? info : counts ? { catalogPath, failed: true } : null);
      if (counts && (info?.job?.active || info?.progress != null)) timer = setTimeout(refresh, 1500);
    }
    window.addEventListener("semantic:changed", refresh);
    void refresh();
    return () => {
      generation++;
      clearTimeout(timer);
      window.removeEventListener("semantic:changed", refresh);
    };
  }, [catalogPath, counts]);
  return status?.catalogPath === catalogPath ? status : null;
}
