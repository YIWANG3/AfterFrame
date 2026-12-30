// The search box's image (components/SearchBox.jsx): the photos that look like
// the one dropped on it, pasted or picked. Its text is searched as it is typed
// (useWorkspace).
import { useEffect, useEffectEvent, useRef, useState } from "react";
import api from "../api";

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

export default function useImageSearch({ workspaceRef, workspace, catalogPath, personGroup, onShown }) {
  const active = useRef(null); // the id of the search that is out
  const [busy, setBusy] = useState(false);
  // What went wrong, shown under the box until the next try.
  const [error, setError] = useState(null);

  function cancel() {
    const id = active.current;
    active.current = null;
    setBusy(false);
    if (id) void api.cancelReference(id).catch(() => {});
  }
  const stop = useEffectEvent(cancel);
  useEffect(() => () => stop(), []);

  // Typing on, or going somewhere else, is an answer to a search still out.
  const { status, activeCollectionId, activeFolderPath, activeSmartCollectionId, similarTo, query, filters } = workspace;
  const askedAt = JSON.stringify([catalogPath, status, activeCollectionId, activeFolderPath, activeSmartCollectionId, similarTo, query, filters]);
  useEffect(() => { stop(); setError(null); }, [askedAt]);

  async function search(files) {
    cancel();
    setError(null);
    // A null list is an explicit request to read the clipboard. Never fall
    // through to it after an empty drop, cancelled picker or unreadable file.
    if (files && files.length !== 1) { setError("oneImage"); return; }
    const file = files?.[0];
    if (file?.size > MAX_IMAGE_BYTES) { setError("tooLarge"); return; }
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    // Its answer counts only while it is still the last one and the same
    // catalog is open.
    const current = () => active.current === id && workspaceRef.current.info?.catalogPath === catalogPath;
    try {
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
      if (!current()) return;
      const result = await api.searchReference({ id, catalogPath, bytes, clipboard: !file });
      if (!current() || result?.error === "cancelled") return;
      if (!result?.ids?.length) { setError(result?.error || "failed"); return; }
      onShown();
      workspaceRef.current.showReference(result, personGroup);
    } catch {
      if (current()) setError("failed");
    } finally {
      if (active.current === id) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return { busy, error, cancel, clearError: () => setError(null), search };
}
