import api from "../../../api";
import { useEffect, useState } from "react";

// Depth model picker state: the CoreML model the depth is worked out with, which
// the user can swap for one of their own. Loads the active selection on mount;
// after a pick or a reset the photo's depth is worked out again by that model.
export function useDepthModel({ onComputeDepth, onError }) {
  const [depthModel, setDepthModel] = useState(null);

  useEffect(() => {
    if (!api.has("getDepthModel")) return;
    api.getDepthModel().then(setDepthModel).catch(() => {});
  }, []);

  async function pickDepthModel() {
    if (!api.has("pickDepthModel")) return;
    try {
      const next = await api.pickDepthModel();
      if (next) {
        setDepthModel(next);
        await onComputeDepth?.({ force: true });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  async function resetDepthModel() {
    if (!api.has("resetDepthModel")) return;
    try {
      const next = await api.resetDepthModel();
      setDepthModel(next);
      await onComputeDepth?.({ force: true });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  return { depthModel, pickDepthModel, resetDepthModel };
}
