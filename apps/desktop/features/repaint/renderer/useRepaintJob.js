// The repaint an open panel has to do with: the one it started, any other of its
// photo (from before the photo was closed, an agent's), or the one in the way of
// a start, as only one runs at a time.
//
// Only the first is handed on when it is done (onResult): the others stay what
// the job makes of them, a version of their photo in the library.

import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import api from "../../../src/api";

const POLL_MS = 1500;

// What a rejected IPC call says, without Electron's words around it.
const messageOf = (error) => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/**
 * @param {object} args
 *   originAssetId: the photo a repaint of this panel is of
 *   repaintingAssetId: the photo the app knows a repaint to be made of, or null
 *   followed: a ref that gets the id of the job of this photo the panel tells
 *     the end of, also after it: the app hears of a failure by itself, a
 *     little later or sooner, and leaves the telling of that one to the panel.
 *     Null while another tool is in front, and when the panel is closed
 *   onStarted({ jobId }): a job was started here, the panel closed meanwhile or not
 *   onResult({ jobId, assetId, path }): one started here is done
 *   onEnd(): one of this photo is over, well or not
 * @returns {{ whose: null | "here" | "photo" | "other", starting: boolean, error: string | null, start(options): Promise<void> }}
 *   whose: whose repaint is running; error: what went wrong with the last one
 */
export function useRepaintJob({ originAssetId, repaintingAssetId, followed, onStarted, onResult, onEnd }) {
  const [running, setRunning] = useState(null); // { jobId, whose }
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(null);
  const [ofPhoto, setOfPhoto] = useState(null);
  const startedHere = useRef(new Set());
  const lastEnded = useRef(null);
  useImperativeHandle(followed, () => ofPhoto, [ofPhoto]);

  function follow({ jobId, origin }) {
    const whose = startedHere.current.has(jobId) ? "here"
      : originAssetId && origin?.assetId === originAssetId ? "photo" : "other";
    setRunning({ jobId, whose });
    setError(null);
    if (whose !== "other") setOfPhoto(jobId);
  }

  async function start(options) {
    setStarting(true);
    setError(null);
    try {
      const job = await api.startAiRepaint({ ...options, originAssetId });
      if (!job.alreadyRunning) {
        startedHere.current.add(job.jobId);
        onStarted({ jobId: job.jobId });
      }
      follow(job);
    } catch (reason) {
      setError(messageOf(reason));
    }
    setStarting(false);
  }

  // One of this photo that was not started here: it may be running as the panel
  // is opened, and the app says when one is later. One that is being started
  // here is the newer.
  const isRepainted = Boolean(originAssetId) && repaintingAssetId === originAssetId;
  const takeUp = useEffectEvent((job) => {
    if (starting || !originAssetId || job.origin?.assetId !== originAssetId || job.jobId === lastEnded.current) return;
    if (job.running) follow(job);
    else { // over before it was asked about
      lastEnded.current = job.jobId;
      onEnd();
    }
  });
  useEffect(() => {
    if (running) return undefined;
    let live = true;
    let timer = null;
    async function ask() {
      const job = await api.getAiRepaintStatus().catch(() => null);
      if (!live) return;
      if (job) takeUp(job);
      if (isRepainted) timer = window.setTimeout(ask, POLL_MS);
    }
    void ask();
    return () => { live = false; window.clearTimeout(timer); };
  }, [originAssetId, isRepainted, running]);

  const isInFront = useEffectEvent(() => Boolean(followed));
  const over = useEffectEvent(({ jobId, whose }, { status, result, error: reason }, wasInFront) => {
    // Another one may have been started while this one was asked about.
    setRunning((current) => (current?.jobId === jobId ? null : current));
    if (whose === "other") return;
    lastEnded.current = jobId;
    // What was not asked for here is not said a second time when the panel is opened again.
    const saidByApp = whose === "photo" && !followed && !wasInFront;
    if (saidByApp) setOfPhoto(null);
    else if (status === "failed") setError(reason || "");
    onEnd();
    if (whose === "here" && status === "succeeded") onResult({ jobId, assetId: result.asset_id, path: result.output_path });
  });
  useEffect(() => {
    if (!running) return undefined;
    let live = true;
    let timer = null;
    let wasInFront; // the app may have heard of the end since, and left it to the panel
    const askLater = () => {
      wasInFront = isInFront();
      timer = window.setTimeout(ask, POLL_MS);
    };
    async function ask() {
      let job;
      try {
        job = await api.getAiRepaintStatus({ jobId: running.jobId });
      } catch {
        // Not known is not over: one hiccup of the sidecar would lose the result.
        if (live) askLater();
        return;
      }
      if (!live) return;
      if (job.running) askLater();
      else over(running, job, wasInFront);
    }
    askLater();
    return () => { live = false; window.clearTimeout(timer); };
  }, [running]);

  return { whose: running?.whose ?? null, starting, error, start };
}
