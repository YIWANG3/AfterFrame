import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ownsKeys } from "../../ui/layers";
import { displaySize, localFileUrl } from "../../utils/format";
import StripMotion from "./stripMotion";
import { drawnSlots, isSettled, settleTrack, startTrack, stepTrack } from "./photoTrack";

// The photos before and after the one the lightbox shows, for as long as they
// are on the screen. The one shown is the lightbox's own stack of layers
// (`stack`); its picture in here only stands in until those have loaded.
export function usePhotoStrip({ open, items, index, item, photo, slide, layer, stack, viewport, onStep, onRest }) {
  const [strip] = useState(() => new StripMotion());
  const box = useRef(null);
  const [track, setTrack] = useState(null);
  const [loadedId, setLoadedId] = useState(null);

  let current = track;
  if (!open || !item) current = null;
  else if (!track) current = startTrack({ item, index, photo });
  else if (track.id !== item.asset_id || track.index !== index || track.photo !== photo) {
    current = stepTrack(track, { item, index, photo, slide });
  }
  if (current !== track) setTrack(current);
  if (loadedId !== null && current?.id !== track?.id) setLoadedId(null);

  // The photo the lightbox opens on flies in from its card: nothing stands in for it.
  const waiting = Boolean(current?.stepped && loadedId !== current.id);
  useLayoutEffect(() => {
    strip.now = {
      box: box.current, stack: stack.current, viewport: viewport.current, waiting,
      canGo: (way) => Boolean(items?.[index + way]),
      onStep,
      onRest: () => {
        setTrack((now) => (now && !isSettled(now) ? settleTrack(now) : now));
        onRest();
      },
    };
  });
  useLayoutEffect(() => { strip.arrive(current); }, [strip, current]);
  useLayoutEffect(() => { strip.paint(); }, [strip, waiting]);
  useEffect(() => () => strip.arrive(null), [strip]);

  // An arrow with no photo to go to. App's keys do the going.
  const pushed = useEffectEvent((event) => {
    const way = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!way || !photo || !slide || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (items?.[index + way] || !ownsKeys(layer) || event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    strip.bump(way);
  });
  useEffect(() => {
    if (!open) return undefined;
    // App's listener comes before this one, and React shows the photo it goes
    // to in between: the key that came to the first photo is no push past it.
    let page;
    const onKeyDownFirst = () => { page = strip.track?.page; };
    const onKeyDown = (event) => { if (strip.track?.page === page) pushed(event); };
    window.addEventListener("keydown", onKeyDownFirst, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDownFirst, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, strip]);

  return {
    strip, box,
    slots: current ? drawnSlots(current, items) : [],
    loaded: () => setLoadedId(item?.asset_id ?? null),
  };
}

export default function PhotoStrip({ box, slots, filter }) {
  return (
    <div ref={box} aria-hidden="true" data-lightbox-strip className="pointer-events-none absolute inset-0" style={{ filter }}>
      {slots.map(({ page, item }) => {
        const file = item.image_preview_path || item.preview_path || item.raw_preview_path;
        const { width, height } = displaySize(item);
        return (
          <div key={`${page}:${item.asset_id}`} data-page={page} className="absolute inset-0" style={{ visibility: "hidden", willChange: "transform" }}>
            {file && item.asset_type !== "audio" ? (
              // Where the lightbox fits it: whole, and no larger than it is.
              <img
                src={localFileUrl(file, item.modified_time || item.image_metadata?.modified_time)}
                alt=""
                draggable={false}
                decoding="sync"
                onError={(event) => { event.currentTarget.hidden = true; }}
                className="absolute inset-0 m-auto max-h-full max-w-full select-none object-contain"
                style={width && height ? { width, height } : undefined}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
