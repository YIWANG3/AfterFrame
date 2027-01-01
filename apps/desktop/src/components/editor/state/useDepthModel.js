import api from "../../../api";
import { useEffect, useRef, useState } from "react";

// Whether the user can have the depth worked out with a model of their own: a Core ML one, so
// not on Windows.
export const canPickDepthModel = () => api.platform !== "win32";

// Depth model picker state: the model the depth is worked out with, which the
// user can swap for one of their own. Loads the active selection on mount;
// after a pick or a reset the photo's depth is worked out again by that model.
export function useDepthModel({ onComputeDepth, onError, onExternalChange }) {
  const [depthModel, setDepthModel] = useState(null);

  useEffect(() => {
    if (!api.has("getDepthModel")) return;
    let current = true;
    api.getDepthModel().then((model) => { if (current) setDepthModel(model); }).catch(() => {});
    return () => { current = false; };
  }, []);

  // Settings can open above the editor. Keep its picker and any existing
  // depth preview in sync without starting depth inference on other photos.
  const external = useRef(onExternalChange);
  useEffect(() => { external.current = onExternalChange; }, [onExternalChange]);
  const listening = !!onExternalChange;
  useEffect(() => {
    if (!listening) return undefined;
    function changed(event) {
      setDepthModel(event.detail);
      external.current?.();
    }
    globalThis.addEventListener?.("depth-model:changed", changed);
    return () => globalThis.removeEventListener?.("depth-model:changed", changed);
  }, [listening]);

  async function apply(next) {
    setDepthModel(next);
    if (onComputeDepth) await onComputeDepth({ force: true });
    else window.dispatchEvent(new CustomEvent("depth-model:changed", { detail: next }));
  }

  async function pickDepthModel() {
    if (!api.has("pickDepthModel")) return;
    try {
      const next = await api.pickDepthModel();
      if (next) await apply(next);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  async function resetDepthModel() {
    if (!api.has("resetDepthModel")) return;
    try {
      const next = await api.resetDepthModel();
      await apply(next);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  return { depthModel, pickDepthModel, resetDepthModel };
}
