import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { Button } from "../ui";

const refresh = () => window.dispatchEvent(new Event("semantic:changed"));

// The dialog owns the transfer, but the library owns a started job. Closing
// cancels only our transfer and detaches the search from any later job result.
export default function SearchPreparation({ catalogPath, info, busy, hasQuery, onPrepared }) {
  const { t } = useTranslation("nav", { keyPrefix: "semantic" });
  const [pending, setPending] = useState(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(null);
  const [follow, setFollow] = useState(null);
  const cancel = useCallback(() => {
    const id = request.current;
    request.current = null;
    if (id) void api.semanticAction({ action: "cancel", catalogPath, transferId: id }).catch(() => {});
  }, [catalogPath]);
  useEffect(() => cancel, [cancel]);

  // Both a job and an already-prepared library finish through an effect.
  // Read the latest query and filter choices, even after a long transfer.
  const finish = useEffectEvent(() => {
    if (!follow || busy) return;
    const job = info?.job;
    if (!follow.ready && (!job || job.jobId !== follow.jobId || job.active)) return;
    setFollow(null);
    if (follow.ready || (job.status === "succeeded" && info.indexed > 0)) onPrepared();
    else setError(t(job.status === "cancelled" ? "stopped" : "prepareError"));
  });
  useEffect(() => { finish(); }, [info, follow, busy]);

  if (!info) return <p role="status" className="mt-3 text-xs text-muted">{t("checking")}</p>;
  if (info.failed) return (
    <div className="mt-3 flex items-center justify-between text-xs">
      <span role="alert">{t("checkError")}</span>
      <Button size="sm" onClick={refresh}>{t("retry")}</Button>
    </div>
  );
  const { installed, available, present, progress, job, indexed, total, waitingForPreview } = info;
  const ready = installed && indexed >= total && total > 0;
  const blocked = !available || (present && !installed) || !total;
  const transferring = pending === "download" || pending === "import" || pending === "cancelling" || progress != null;
  const preparing = job?.active || pending === "index";
  if (available && ready && !preparing && !waitingForPreview && !error) return null;

  async function recover(action) {
    if (pending || busy) return;
    setPending(action);
    setError("");
    setConfirmRemoval(false);
    if (action === "stop") setFollow(null);
    try {
      await api.semanticAction({ action, catalogPath, jobId: job?.jobId });
    } catch {
      setError(t("recoverError"));
    } finally {
      setPending(null);
      refresh();
    }
  }

  async function prepare(action) {
    if (request.current || busy || pending || preparing || transferring || blocked) return;
    const id = crypto.randomUUID();
    request.current = id;
    setPending(action);
    setError("");
    let timer;
    let installing = !installed;
    try {
      if (!installed) {
        timer = setInterval(refresh, 1000);
        const result = await api.semanticAction({ action, catalogPath, transferId: id });
        if (request.current !== id || !result?.installed) return;
        clearInterval(timer);
        installing = false;
      }
      setPending("index");
      const started = await api.semanticAction({ action: "index", catalogPath, expectedTotal: total });
      if (request.current !== id) return;
      if (started?.changed) setError(t("scopeChanged"));
      else if (started?.jobId) {
        setFollow({ jobId: started.jobId });
        window.dispatchEvent(new CustomEvent("semantic:started", { detail: started }));
      } else if (started?.ready) setFollow({ ready: true });
      else setError(t("prepareError"));
    } catch (err) {
      if (request.current === id) setError(err.spaceError ? err.message : t(installing ? "installError" : "prepareError"));
    } finally {
      clearInterval(timer);
      if (request.current === id) request.current = null;
      setPending(null);
      refresh();
    }
  }

  return (
    <section data-testid="search-preparation" className="mt-3 space-y-2 rounded-lg bg-[var(--fill-2)] p-3 text-xs leading-relaxed text-muted">
      {transferring ? (
        <div className="flex items-center justify-between gap-2">
          <span role="status">{t(pending === "cancelling" ? "cancelling" : pending === "import" ? "importing" : "downloading", { percent: Math.floor((progress || 0) * 100) })}</span>
          {(pending === "download" || pending === "import") && (
            <Button size="sm" onClick={() => { cancel(); setPending("cancelling"); }}>{t("cancel")}</Button>
          )}
        </div>
      ) : preparing ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p role="status" className="font-medium text-text">{t("progress", { indexed, total })}</p>
            {job?.active && <Button size="sm" disabled={!!pending || busy} onClick={() => recover("stop")}>{t("stop")}</Button>}
          </div>
          <progress value={indexed} max={total || 1} aria-label={t("title")} className="h-1.5 w-full accent-accent" />
          <p>{t(job?.paused ? "paused" : follow && hasQuery ? "background" : "observing")}</p>
        </>
      ) : blocked ? (
        <>
          <p role="status">{t(!available ? "unavailable" : !total ? (waitingForPreview ? "noPreviews" : "noPhotos") : "incomplete")}</p>
          {available && total > 0 && present && !installed && (
            confirmRemoval ? (
              <div className="space-y-2">
                <p>{t("confirmRemoval")}</p>
                <div className="flex justify-end gap-2">
                  <Button size="sm" onClick={() => setConfirmRemoval(false)}>{t("cancel")}</Button>
                  <Button size="sm" variant="danger" onClick={() => recover("remove-incomplete")}>{t("remove")}</Button>
                </div>
              </div>
            ) : <Button size="sm" disabled={!!pending} onClick={() => setConfirmRemoval(true)}>{t("remove")}</Button>
          )}
          {!total && waitingForPreview > 0 && <Button size="sm" onClick={refresh}>{t("retry")}</Button>}
        </>
      ) : !ready && (
        <>
          <p className="font-medium text-text">{t(indexed >= total ? "restore" : "scope", { count: Math.max(0, total - indexed) })}</p>
          <p>{!installed && t("size")} {t("privacy")} {t(info.auto ? "autoOn" : "once")}</p>
          {indexed > 0 && <p>{t("progress", { indexed, total })}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {!installed && <Button size="sm" variant="ghost" disabled={busy} onClick={() => prepare("import")}>{t("offline")}</Button>}
            <Button size="sm" variant={installed && indexed ? "secondary" : "primary"} disabled={busy}
              onClick={() => prepare(installed ? "index" : "download")}>
              {t(installed ? "prepare" : "download")}
            </Button>
          </div>
        </>
      )}
      {waitingForPreview > 0 && <p>{t("waiting", { count: waitingForPreview })}</p>}
      {!error && !blocked && !preparing && !transferring && !ready && job?.status === "failed" && <p role="alert" className="text-rose-500">{t("prepareError")}</p>}
      {error && <p role="alert" className="text-rose-500">{error}</p>}
    </section>
  );
}
