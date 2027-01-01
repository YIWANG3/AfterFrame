// The one-time offer to analyze the photos, after the first import of a new
// user's own. Only a first launch arms it, so someone who updates never sees
// it. The same analyses are in Settings ▸ Photo Analysis, whenever wanted.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { resolvePhase } from "../utils/importJob";
import { usePref } from "./usePref";

const PROGRESS_MS = 1000;
const TOAST = "picture-model";
export const stageOf = (value) =>
  (value === "done" || typeof value?.since === "number" || typeof value?.catalog === "string" ? value : undefined);

const follow = (jobType, job) => {
  if (job?.jobId) window.dispatchEvent(new CustomEvent("analysis:started", { detail: { jobId: job.jobId, jobType } }));
};

const busy = () => Object.assign(new Error("Busy"), { busy: true });

// What this computer can run on the photos of the open library, and what it
// has to download for that. An analysis that none of them is for is left out:
// RAW files have no text or people read from them.
export async function offeredAnalyses(catalogPath) {
  const [people, counts, pictures] = await Promise.all([
    api.can("people") ? api.getPeopleSettings().catch(() => null) : null,
    api.getAnalysisStatus().catch(() => null),
    api.semanticStatus(true).catch(() => null),
  ]);
  if (counts?.catalogPath !== catalogPath) return null;
  const here = pictures?.catalogPath === catalogPath && pictures.available && pictures.total > 0;
  return {
    people: !!people?.activeModel?.available && counts.people.total > 0,
    text: ["darwin", "win32"].includes(api.platform) && counts.text.total > 0,
    // A model left half there is put right in Settings.
    scene: here && (pictures.installed || !pictures.present),
    installed: !!pictures?.installed,
    size: pictures?.files?.reduce((sum, [, bytes]) => sum + bytes, 0) || 0,
  };
}

// `finished`: the job that ended last. `hasPhotos`: the library on screen has some.
export default function useAnalysisOffer({ catalogPath, isSample, hasPhotos, finished, pushToast, updateToast, dismissToasts, openSettings }) {
  const { t } = useTranslation("app", { keyPrefix: "analysisOffer" });
  // null: not a new user. `since` the first launch it waits for an import,
  // then it is about the library (`catalog`) that had one, until "done";
  // `started`: what a Start began there before another analysis couldn't.
  const [stage, setStage] = usePref("setup.analysis", null, stageOf);
  const since = stage?.since;
  // Here and not in the card, which is gone while another view is open.
  const [chosen, setChosen] = useState({ people: true, text: true, scene: false });
  const onScreen = useRef(null);
  useEffect(() => { onScreen.current = catalogPath; }, [catalogPath]);
  const finishedImport = finished?.jobType === "import" ? finished.jobId : null;

  // The import that has just ended; as the library opens its last one, which
  // may have ended while another library was on screen.
  useEffect(() => {
    if (!since || !catalogPath || isSample) return;
    void (async () => {
      const job = await api.getImportStatus(finishedImport);
      // The library writes its times in UTC without saying so.
      const begun = Date.parse(`${job?.createdAt?.replace(" ", "T")}Z`);
      if (job?.status !== "succeeded" || !(begun >= since) || !resolvePhase(job)?.result.newly_added) return;
      const can = await offeredAnalyses(catalogPath);
      // Another import may have ended by now, which makes no difference; an
      // answer given by now does.
      if (onScreen.current === catalogPath && can && (can.people || can.text || can.scene)) setStage((now) => (now?.since ? { catalog: catalogPath } : now));
    })().catch(() => {});
  }, [since, catalogPath, isSample, finishedImport, setStage]);

  // The model for what the pictures show. It goes on after the card is gone,
  // and when another library is opened. Settings has the same download, with
  // its Cancel; one begun there is waited for (ipc/semantic.js).
  async function download(path) {
    const changed = () => window.dispatchEvent(new Event("semantic:changed"));
    const progress = { label: t("progress"), onClick: () => openSettings("analysis") };
    const toast = pushToast({ key: TOAST, title: t("downloading"), message: t("downloadingHint"), ttl: 0, actions: [progress] });
    let timer = setInterval(async () => {
      const info = await api.semanticStatus(false).catch(() => null);
      if (timer && info?.progress != null) updateToast(toast, { title: `${t("downloading")} · ${Math.floor(info.progress * 100)}%` });
    }, PROGRESS_MS);
    changed();
    try {
      // Answered with nothing when it was cancelled in Settings.
      await api.semanticAction({ catalogPath: path, action: "download" });
      dismissToasts([TOAST]);
    } catch (error) {
      pushToast({
        key: TOAST, tone: "error", ttl: 0, title: t("downloadFailed"),
        message: error?.spaceError ? error.message : t("downloadFailedHint"), actions: [progress],
      });
    } finally {
      clearInterval(timer);
      timer = null;
      changed();
    }
  }

  // Each that has started is turned on for later imports too, as its switch in
  // Settings does. When one can't, the card stays for what has not started.
  async function start({ people, text, scene }) {
    const path = catalogPath;
    const started = [];
    try {
      if (people) {
        // One that runs, or is paused, has its list of photos already.
        if ((await api.getPeopleIndexStatus())?.active) throw busy();
        follow("people_index", await api.startPeopleIndex({ force: false, catalogPath: path }));
        await api.setPeopleAutoIndexOnImport(true);
        started.push("people");
      }
      if (text) {
        const job = await api.startLocalOcr({ library: true, force: false, catalogPath: path });
        if (job?.busy) throw busy();
        follow("local_ocr", job);
        await api.setTextAutoOnImport(true);
        started.push("text");
      }
      if (scene) {
        const info = await api.semanticStatus(false);
        await api.semanticAction({ catalogPath: path, action: info?.installed ? "auto-on" : "auto-later" });
        if (!info?.installed) void download(path);
      }
    } catch (error) {
      if (started.length) setStage({ catalog: path, started: [...(stage.started || []), ...started] });
      throw error;
    } finally {
      window.dispatchEvent(new Event("analysis:changed"));
    }
    setStage("done");
  }

  return {
    due: !!catalogPath && stage?.catalog === catalogPath && !isSample && hasPhotos,
    // By the second, as the library writes its times.
    arm: useCallback(() => setStage({ since: Math.floor(Date.now() / 1000) * 1000 }), [setStage]),
    later: () => setStage("done"),
    started: stage?.started,
    chosen,
    choose: (id, on) => setChosen((all) => ({ ...all, [id]: on })),
    start,
  };
}
