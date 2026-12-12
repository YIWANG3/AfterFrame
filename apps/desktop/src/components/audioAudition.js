import { useSyncExternalStore } from "react";

// Which track the player holds and whether it is sounding. Cards, the
// Inspector and the lightbox read only their own track's status, so a play or
// pause re-renders the one card that shows it, never the whole gallery.
let current = { id: null, playing: false };
let handler = null;
const listeners = new Set();
// Where the track is, 0 to 1. The player writes it to the covers of the
// track on each frame as a CSS property, never through React state.
let progress = 0;
const progressTargets = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishAudition(id, playing) {
  const next = { id: id == null ? null : String(id), playing: Boolean(playing) };
  if (next.id === current.id && next.playing === current.playing) return;
  current = next;
  for (const listener of listeners) listener();
}

export function clearAudition(id) {
  if (current.id !== String(id)) return;
  paintAuditionProgress(0);
  publishAudition(null, false);
}

export function paintAuditionProgress(value) {
  progress = value;
  for (const element of progressTargets) element.style.setProperty("--audio-progress", value);
}

// A cover of the track in the player follows its position until it lets go.
export function followAuditionProgress(element) {
  progressTargets.add(element);
  element.style.setProperty("--audio-progress", progress);
  return () => {
    progressTargets.delete(element);
    element.style.removeProperty("--audio-progress");
  };
}

// The player of the open catalog takes the requests. A card asks it the same
// way a double-click does: the same track toggles, another one replaces it.
export function provideAudition(fn) {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

export function auditionAudio(item) {
  handler?.(item);
}

export function useAuditionStatus(id) {
  return useSyncExternalStore(subscribe, () => {
    if (id == null || current.id !== String(id)) return null;
    return current.playing ? "playing" : "paused";
  });
}
