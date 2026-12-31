import { useCallback, useEffect, useRef, useState } from "react";
import { PawPrint } from "lucide-react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { Button, Modal, ProgressBar } from "../ui";
import { formatDownload } from "../utils/format";

// This action adds cats and dogs to one scan. The app-wide switches in
// Settings remain independent, including automatic scans after imports.
export default function PetRecognition({ people, catalogPath, onOpenSettings }) {
  const { t } = useTranslation("nav", { keyPrefix: "people" });
  const { modelState, petsReady, petModelMissing, refreshModelState, startPetScan, scan } = people;
  const { pets, autoIndexOnImport } = modelState;
  const { download, activeModel } = pets;
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const request = useRef(null);
  const progress = download?.progress;
  const incomplete = !activeModel && download?.present && !download.installed;
  const busy = !!pending || progress != null;
  const downloading = pending === "download" || (!pending && progress != null);
  const cancel = useCallback(() => {
    const transferId = request.current;
    request.current = null;
    if (transferId) void api.petModelAction({ action: "cancel", transferId, catalogPath }).catch(() => {});
  }, [catalogPath]);
  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(refreshModelState, 900);
    return () => clearInterval(timer);
  }, [busy, refreshModelState]);

  function close() {
    cancel();
    setOpen(false);
    setRemove(false);
    setError("");
  }

  async function run(action) {
    if (request.current || busy || scan.active) return;
    const transferId = crypto.randomUUID();
    request.current = transferId;
    setPending(action);
    setRemove(false);
    setError("");
    let installing = action === "download" || action === "import";
    try {
      if (action === "remove-incomplete") {
        await api.petModelAction({ action, transferId, catalogPath });
        return;
      }
      if (installing) {
        const result = await api.petModelAction({ action, transferId, catalogPath });
        if (request.current !== transferId || !result?.installed) return;
        installing = false;
      }
      const settings = await refreshModelState();
      if (request.current !== transferId) return;
      if (!settings?.activeModel?.available || !settings.pets?.activeModel?.available) {
        setError(t("petUnavailable"));
        return;
      }
      setPending("scan");
      const started = await startPetScan();
      if (request.current !== transferId) return;
      if (started?.busy) setError(t("petBusy"));
      else if (!started) setError(t("petScanFailed"));
      else setOpen(false);
    } catch (err) {
      if (request.current === transferId) setError(err.spaceError ? err.message : t(action === "remove-incomplete" ? "petRemoveFailed" : installing ? "petInstallFailed" : "petScanFailed"));
    } finally {
      if (request.current === transferId) request.current = null;
      setPending(null);
      void refreshModelState();
    }
  }

  if (petsReady && !open) return null;
  if (!activeModel && !download && !petModelMissing) return null;
  return (
    <div data-testid={petModelMissing ? "pet-model-needed" : "pet-recognition"}
      className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-border/55 bg-chrome px-3 py-2 text-xs text-muted">
      <PawPrint size={16} aria-hidden="true" />
      <span className="flex-1">{progress != null && !pending
        ? t("petDownloading", { percent: Math.floor(progress * 100) })
        : t(scan.active ? "petScanning" : petModelMissing ? "petFilesMissing" : "peopleOnly")}</span>
      {petModelMissing && (
        <Button size="sm" variant="ghost" onClick={() => onOpenSettings?.("analysis")}>{t("settings:models.manage", { keyPrefix: "" })}</Button>
      )}
      {(activeModel || download) && (
        <Button size="sm" variant="tint" disabled={scan.active || busy}
          onClick={() => { setOpen(true); void refreshModelState(); }}>{t("findPets")}</Button>
      )}
      {open && (
        <Modal onClose={close} cardProps={{ role: "dialog", "aria-label": t("findPets"), "data-testid": "pet-setup" }}>
          <div className="space-y-3 p-4 text-xs leading-relaxed text-muted">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-text"><PawPrint size={16} />{t("findPets")}</h2>
            <p>{t("petScope")}</p>
            {!activeModel && download && <p>{t("petSize", { size: Math.round(download.bytes / 1e6) })}</p>}
            <p>{t(!pets.enabled ? "petOnce" : autoIndexOnImport ? "petAutoOn" : "petAlreadyOn")}</p>
            {downloading ? (
              <div className="space-y-2">
                <div className="flex justify-between tabular-nums">
                  <span>{formatDownload(download.bytes, progress || 0)}</span>
                  <span>{Math.floor((progress || 0) * 100)}%</span>
                </div>
                <ProgressBar value={progress} label={t("petDownload")} />
              </div>
            ) : busy && <p role="status">{t(pending === "remove-incomplete" ? "petRemoving" : pending === "scan" ? "petStarting" : "petChecking")}</p>}
            {!busy && incomplete && <p>{t(remove ? "petRemoveConfirm" : "petIncomplete")}</p>}
            {error && <p role="alert" className="text-rose-500">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" autoFocus onClick={close}>{t(pending === "download" || pending === "import" ? "petCancel" : "petsPromptDismiss")}</Button>
              {!busy && (incomplete ? (
                <Button size="sm" variant={remove ? "danger" : "secondary"} disabled={scan.active} onClick={() => remove ? run("remove-incomplete") : setRemove(true)}>
                  {t("petRemove")}
                </Button>
              ) : activeModel ? (
                <Button size="sm" variant="primary" disabled={scan.active} onClick={() => run("scan")}>{t("petStart")}</Button>
              ) : (
                <>
                  <Button size="sm" variant="ghost" disabled={scan.active} onClick={() => run("import")}>{t("petOffline")}</Button>
                  <Button size="sm" variant="primary" disabled={scan.active} onClick={() => run("download")}>{t("petDownload")}</Button>
                </>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
