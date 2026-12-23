import { useEffect, useState } from "react";
import api from "../api";

// Do not send view state, zoom, pan or the destination to the encoder.
export function usePhotoPreview(request) {
  const key = request && JSON.stringify(request);
  const [sample, setSample] = useState(null);
  if (sample && sample.key !== key) setSample(null);
  useEffect(() => {
    if (!key) return;
    const id = crypto.randomUUID();
    let closed = false;
    let recheck;
    const urls = [];
    // Stat only the active photo. Slow removable disks cannot build up
    // requests, and commit still checks the file independently.
    async function check() {
      const current = await api.isPhotoPreviewCurrent(id).catch(() => false);
      if (closed) return;
      if (current) recheck = setTimeout(check, 3000);
      else {
        for (const url of urls) URL.revokeObjectURL(url);
        setSample({ key, problem: "changed" });
      }
    }
    function image({ data, mime, ...details }) {
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      urls.push(url);
      return { ...details, url };
    }
    const timer = setTimeout(async () => {
      try {
        const result = await api.previewPhotoExport({ ...JSON.parse(key), id });
        if (closed) return;
        if (result.problem) setSample({ key, problem: result.problem });
        else {
          setSample({ key, id, before: image(result.before), after: image(result.after) });
          recheck = setTimeout(check, 3000);
        }
      } catch {
        if (!closed) setSample({ key, problem: "decode" });
      }
    }, 220);
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(recheck);
      api.cancelPhotoExport(id).catch(() => {});
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [key]);
  return sample?.key === key ? sample : null;
}
