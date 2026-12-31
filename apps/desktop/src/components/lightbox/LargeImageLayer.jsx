import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import api from "../../api";
import { openLargeImage } from "./largeImage";
import { openPicture } from "./pictures";
import { acquireGpu, createPainter } from "./gpuPainter";

// Whether the display the window is on shows more than SDR white.
const hdrDisplay = typeof matchMedia === "function" ? matchMedia("(dynamic-range: high)") : null;
function onDisplayChange(changed) {
  hdrDisplay?.addEventListener("change", changed);
  return () => hdrDisplay?.removeEventListener("change", changed);
}
// How bright the display goes follows its brightness, and only starts to rise
// once something HDR is on it: until then its 1 is no answer.
const HEADROOM_EVERY_MS = 250;
const HEADROOM_RISES_IN_MS = 1500;

// The lightbox's original, drawn on the GPU: sharp at every zoom, also while it
// moves, where an <img> of the same size has to be rastered again. It covers
// the whole lightbox, as the photo may (it shows through beside the controls
// and under the details), and paints when the lightbox says the view changed.
// On a display that has HDR, a photo that has it is shown in it.
//
// layerKey     the photo and its revision; a new one is a new picture
// path         the original, for the decoder on the GPU; or `url`, any picture
//              an <img> can show
// look         how it looks on paper (shared/proof.mjs), or null
// name         the layer's, for the specs
// getView      () → {scale, tx, ty} in the viewport's CSS pixels, or null
// getSize      () → the photo's size at scale 1, or null
// onFail       it can't be drawn: show it some other way
export default function LargeImageLayer({ ref, layerKey, path, url = null, look = null, name = "gpu", viewportRef, getView, getSize, onFail, onReady }) {
  const canvasRef = useRef(null);
  const painterRef = useRef(null);
  const offsetRef = useRef({ x: 0, y: 0 });
  const dprRef = useRef(0);
  const onHdr = useSyncExternalStore(onDisplayChange, () => Boolean(hdrDisplay?.matches));
  const showsHdr = onHdr && !look;   // paper has no more than white
  // What was opened: whether the photo has HDR, and whether it was asked for.
  const openedRef = useRef(null);
  const [attempt, setAttempt] = useState(0);

  function paint() {
    const view = getView(), size = getSize(), canvas = canvasRef.current;
    if (!painterRef.current || !view || !size || !canvas) return;
    const dpr = window.devicePixelRatio;
    // Another display, or another interface scale.
    if (dpr !== dprRef.current) { layout(); return; }
    painterRef.current.draw({
      left: (offsetRef.current.x + view.tx) * dpr,
      top: (offsetRef.current.y + view.ty) * dpr,
      width: size.width * view.scale * dpr,
      height: size.height * view.scale * dpr,
    });
  }

  function layout() {
    const canvas = canvasRef.current, viewport = viewportRef.current;
    const root = viewport?.closest("[data-layer='lightbox']");
    if (!canvas || !root) return;
    const outer = root.getBoundingClientRect(), inner = viewport.getBoundingClientRect();
    offsetRef.current = { x: inner.left - outer.left, y: inner.top - outer.top };
    canvas.style.left = `${-offsetRef.current.x}px`;
    canvas.style.top = `${-offsetRef.current.y}px`;
    canvas.style.width = `${outer.width}px`;
    canvas.style.height = `${outer.height}px`;
    const dpr = window.devicePixelRatio;
    dprRef.current = dpr;
    const width = Math.round(outer.width * dpr), height = Math.round(outer.height * dpr);
    // Setting either clears the canvas.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    paint();
  }

  const layoutLatest = useEffectEvent(layout);
  const paintLatest = useEffectEvent(paint);
  const failed = useEffectEvent(() => onFail?.(layerKey));
  const ready = useEffectEvent(() => onReady?.());
  const wantsHdr = useEffectEvent(() => showsHdr);
  const wear = useEffectEvent((painter) => painter.setLook(look));
  useImperativeHandle(ref, () => ({ paint }));

  useEffect(() => {
    const viewport = viewportRef.current;
    const root = viewport?.closest("[data-layer='lightbox']");
    if (!root || typeof ResizeObserver === "undefined") return undefined;
    const update = () => layoutLatest();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    observer.observe(viewport);
    // A display with another pixel ratio changes no CSS size.
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [viewportRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    let alive = true;
    // The canvas belongs to this effect even while prepare() is pending.
    // Release it before the next photo configures the same WebGPU context.
    let painter = null;
    let headroomTimer = 0;
    const hdr = wantsHdr();
    openedRef.current = null;
    const request = url ? openPicture(url) : openLargeImage(path, { hdr });
    async function followHeadroom(since) {
      const headroom = await api.largeImageHeadroom();
      if (!alive || painterRef.current !== painter) return;
      const risen = headroom > 1.05 || performance.now() - since > HEADROOM_RISES_IN_MS;
      if (risen && painter.setHeadroom(headroom)) paintLatest();
      headroomTimer = setTimeout(() => followHeadroom(since).catch(() => {}), HEADROOM_EVERY_MS);
    }
    async function show() {
      const [gpu, image] = await Promise.all([acquireGpu(), request.promise]);
      if (!alive) return;   // the cleanup cancelled the request, which closed the frame
      if (!gpu || !image) { request.cancel(); failed(); return; }
      openedRef.current = { hdr: image.hdr, asked: hdr };
      painter = createPainter(gpu, canvas, image, () => {
        if (painterRef.current === painter) painterRef.current = null;
        canvas.style.visibility = "hidden";
        if (alive) failed();
      });
      let drawn = false;
      try { drawn = await painter.prepare(); } catch { /* falls back */ }
      if (!alive || !drawn) {
        painter.destroy();
        if (alive) failed();
        return;
      }
      painterRef.current = painter;
      wear(painter);
      layoutLatest();
      canvas.style.visibility = "visible";
      canvas.dataset.hdr = String(painter.hdr);
      ready();
      if (painter.hdr) followHeadroom(performance.now()).catch(() => {});
    }
    show().catch(() => { request.cancel(); if (alive) failed(); });
    return () => {
      alive = false;
      clearTimeout(headroomTimer);
      request.cancel();
      painter?.destroy();
      painterRef.current = null;
      canvas.style.visibility = "hidden";
    };
  }, [layerKey, path, url, attempt]);

  useLayoutEffect(() => {
    const painter = painterRef.current;
    if (!painter) return;
    // Opened with its highlights: it is opened again without them (below).
    if (look && painter.hdr) { canvasRef.current.style.visibility = "hidden"; return; }
    painter.setLook(look);
    paintLatest();
  }, [look]);

  // The window is on another display now, or the photo on paper.
  useEffect(() => {
    const opened = openedRef.current;
    if (opened?.hdr && opened.asked !== showsHdr) setAttempt((n) => n + 1);
  }, [showsHdr]);

  return (
    <canvas
      ref={canvasRef}
      data-lightbox-layer={name}
      aria-hidden="true"
      className="pointer-events-none absolute max-w-none select-none"
      style={{ visibility: "hidden" }}
    />
  );
}
