import { useEffect, useState } from "react";
import { localFileUrl } from "../utils/format";
import { timesReplaced } from "../utils/replacedFiles";
import { BUCKETS, measureAudio } from "./audioWaveform";
import { readWaveform, saveWaveform } from "./waveformCache";

const MAX_BYTES = 64 * 1024 ** 2;
const MAX_SECONDS = 10 * 60;
const recent = new Map();
const pending = new Map();
let running = false;

export function canMeasureAudio(item, seconds) {
  const size = Number(item.image_metadata?.file_size);
  return item.source_local === true && item.exists_on_disk !== false && !item.source_changed
    && size > 0 && size <= MAX_BYTES && seconds > 0 && seconds <= MAX_SECONDS;
}

async function load(job) {
  const { id, revision, url, controller: { signal } } = job;
  const cached = await readWaveform(id, revision);
  if (signal.aborted || cached) return cached;

  const response = await fetch(url, { signal });
  if (!response.ok || Number(response.headers.get("Content-Length")) > MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  const bytes = await response.arrayBuffer();
  if (signal.aborted || bytes.byteLength > MAX_BYTES) return null;
  const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  if (signal.aborted || buffer.duration > MAX_SECONDS) return null;
  const measurements = measureAudio(buffer);
  void saveWaveform(id, revision, measurements);
  return measurements;
}

// One full decode at a time, shared by card, inspector, filmstrip and player.
// The playing file goes next even with a screenful of thumbnails waiting.
async function pump() {
  if (running) return;
  running = true;
  try {
    while (pending.size) {
      const job = [...pending.values()].find((entry) => entry.playing) || pending.values().next().value;
      const data = await load(job).catch(() => null);
      if (job.controller.signal.aborted) continue;
      pending.delete(job.key);
      if (data) {
        if (recent.size >= 512) recent.delete(recent.keys().next().value);
        recent.set(job.key, data);
      }
      for (const listener of job.listeners) listener({ key: job.key, data });
    }
  } finally {
    running = false;
  }
}

function subscribe(request, listener) {
  const { key } = request;
  if (recent.has(key)) {
    listener({ key, data: recent.get(key) });
    return () => {};
  }
  let job = pending.get(key);
  if (!job) {
    job = { ...request, controller: new AbortController(), listeners: new Set() };
    pending.set(key, job);
  }
  job.playing ||= request.playing;
  job.listeners.add(listener);
  void pump();
  return () => {
    job.listeners.delete(listener);
    if (!job.listeners.size && pending.get(key) === job) {
      pending.delete(key);
      job.controller.abort();
    }
  };
}

export function useAudioWaveform(item, { artwork, duration } = {}) {
  const [state, setState] = useState(null);
  const meta = item.image_metadata || {};
  const hasCover = meta.has_cover;
  const id = item.asset_id;
  const path = item.image_path;
  const modified = item.modified_time || meta.modified_time;
  // The bucket count is part of the version, so a cache from before a
  // change in resolution is measured again.
  const revision = JSON.stringify([modified, meta.file_size, timesReplaced(path), BUCKETS]);
  const enabled = id && path && canMeasureAudio(item, artwork ? meta.duration : duration);
  const key = enabled ? JSON.stringify([id, revision]) : null;
  useEffect(() => {
    if (!key) return undefined;
    const request = { key, id, revision, url: localFileUrl(path, modified), playing: !artwork };
    if (!artwork) return subscribe(request, setState);

    // Skip cards scrolled past quickly and give pending album art time to arrive.
    let timer;
    let unsubscribe;
    const observer = new IntersectionObserver(([entry]) => {
      clearTimeout(timer);
      if (entry.isIntersecting) {
        timer = setTimeout(() => { unsubscribe ??= subscribe(request, setState); }, hasCover ? 750 : 100);
      } else {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    });
    observer.observe(artwork.current);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [artwork, key, id, revision, path, modified, hasCover]);
  return key && state?.key === key ? state.data : recent.get(key);
}
