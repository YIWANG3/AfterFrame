// On a phone, Back (the button, or the swipe from the edge) closes what is
// open over the gallery instead of leaving the page: the history has one entry
// for each of them, and Back closes the one on top. Closing one any other way
// takes its entry back.

import { useEffect, useEffectEvent } from "react";

const KEY = "afterframeLayers";
// What is open, the top one last: { close }.
const layers = [];
let scheduled = false;
let ownMove = false;

const entries = () => window.history.state?.[KEY] || 0;

// One entry for each layer: made and taken back once everything that opens and
// closes together has (a layer giving way to another keeps its entry).
function sync() {
  scheduled = false;
  if (ownMove) return;
  const have = entries();
  for (let n = have + 1; n <= layers.length; n += 1) window.history.pushState({ [KEY]: n }, "");
  if (have > layers.length) {
    ownMove = true;
    window.history.go(layers.length - have);
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(sync, 0);
}

function handlePopState() {
  if (ownMove) ownMove = false;
  else for (const layer of layers.slice(entries()).reverse()) layer.close();
  schedule();
}

function listen() {
  // A reload keeps the entry, not what it stood for.
  if (entries()) window.history.replaceState(null, "");
  window.addEventListener("popstate", handlePopState);
}

let listening = false;

export default function useBackCloses(open, onClose) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!open) return undefined;
    if (!listening) {
      listening = true;
      listen();
    }
    const layer = { close: () => close() };
    layers.push(layer);
    schedule();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      schedule();
    };
  }, [open]);
}
