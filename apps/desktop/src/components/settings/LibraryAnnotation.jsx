import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../../api";
import { Button, Modal, Toggle } from "../../ui";
import { TOP_LAYER_ATTR } from "../../utils/topLayer";
import { FieldRow } from "./SettingsPrimitives";

export default function LibraryAnnotation({ catalogPath, editorOpen }) {
  const { t } = useTranslation("settings");
  const [policy, setPolicy] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  useEffect(() => {
    // Account sign-in can change inside the editor even when it is cancelled.
    if (!catalogPath || editorOpen) return undefined;
    let live = true;
    async function reload() {
      const id = ++generation.current;
      setConfirming(false);
      setFailed(false);
      setBusy(true);
      try {
        const next = await api.annotationImportPolicy({ catalogPath });
        if (live && generation.current === id) setPolicy(next);
      } catch {
        if (live && generation.current === id) setFailed(true);
      } finally {
        if (live && generation.current === id) setBusy(false);
      }
    }
    void reload();
    window.addEventListener("annotation-settings:changed", reload);
    return () => {
      live = false;
      window.removeEventListener("annotation-settings:changed", reload);
    };
  }, [catalogPath, editorOpen]);

  async function change(enable) {
    if (busy || !policy) return;
    const id = ++generation.current;
    setFailed(false);
    setBusy(true);
    try {
      const next = await api.annotationImportPolicy({ catalogPath, enable, recipient: policy.recipient });
      if (generation.current === id) setPolicy(next);
    } catch {
      const latest = await api.annotationImportPolicy({ catalogPath }).catch(() => null);
      if (generation.current === id) {
        setPolicy(latest);
        setFailed(true);
      }
    } finally {
      if (generation.current === id) {
        setConfirming(false);
        setBusy(false);
      }
    }
  }

  const title = t("annotation.autoOnImport");
  const text = (key) => t("annotation.importPolicy." + key, { library: policy?.library, name: policy?.name });
  const hint = !catalogPath ? text("noLibrary") : !policy ? null
    : policy.enabled ? text("enabled") : !policy.name ? text("noService") : text("off");
  return (
    <FieldRow label={title} data-testid="library-annotation" hint={
      <div className="space-y-1 break-words" aria-live="polite">
        {policy?.legacy && <p>{text("legacy")}</p>}
        {hint && <p>{hint}</p>}
        {policy?.enabled && <p>{text("stop")}</p>}
        {policy?.paused && <p>{text("paused")}</p>}
        {failed && <p role="alert" className="text-rose-500">{text("failed")}</p>}
      </div>
    }>
      {policy?.paused && <Button size="sm" disabled={busy} onClick={() => change(false)}>{text("revoke")}</Button>}
      <Toggle on={policy?.enabled} label={title} disabled={busy || !policy?.recipient}
        onChange={(enable) => enable ? setConfirming(true) : change(false)} />
      {confirming && <Modal portal z="confirm" size="w-full max-w-[420px]" onClose={busy ? undefined : () => setConfirming(false)}
        cardProps={{ role: "dialog", "aria-label": title, "data-testid": "allow-import-annotation", [TOP_LAYER_ATTR]: "true" }}>
        <div className="max-h-[88vh] space-y-3 overflow-auto break-words p-4 text-xs leading-relaxed text-muted">
          <h2 className="text-sm font-semibold text-text">{text("question")}</h2>
          <p>{text("scope")}</p>
          <p>{text("privacy")}</p>
          <p>{text("stop")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" autoFocus disabled={busy} onClick={() => setConfirming(false)}>{text("cancel")}</Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => change(true)}>{text("allow")}</Button>
          </div>
        </div>
      </Modal>}
    </FieldRow>
  );
}
