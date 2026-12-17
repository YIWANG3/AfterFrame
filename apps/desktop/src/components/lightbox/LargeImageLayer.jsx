import { useEffect, useEffectEvent, useImperativeHandle, useRef } from "react";
import { openLargeImage } from "./largeImage";
import { acquireGpu, createPainter } from "./gpuPainter";

// The lightbox's original, drawn on the GPU: sharp at every zoom, also while it
// moves, where an <img> of the same size has to be rastered again. It covers
// the whole lightbox, as the photo may (it shows through beside the controls
// and under the details), and paints when the lightbox says the view changed.
//
// layerKey     the photo and its revision; a new one is a new picture
// getView      () → {scale, tx, ty} in the viewport's CSS pixels, or null
// getSize      () → the photo's size at scale 1, or null
// onFail       it can't be drawn: show it some other way
export default function LargeImageLayer({ ref, layerKey, path, viewportRef, getView, getSize, onFail, onReady }) {
  const canvasRef = useRef(null);
  const painterRef = useRef(null);
  const offsetRef = useRef({ x: 0, y: 0 });
  const dprRef = useRef(0);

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
  const failed = useEffectEvent(() => onFail?.(layerKey));
  const ready = useEffectEvent(() => onReady?.());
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
    const request = openLargeImage(path);
    async function show() {
      const [gpu, image] = await Promise.all([acquireGpu(), request.promise]);
      if (!alive) return;   // the cleanup cancelled the request, which closed the frame
      if (!gpu || !image) { request.cancel(); failed(); return; }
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
      layoutLatest();
      canvas.style.visibility = "visible";
      ready();
    }
    show().catch(() => { request.cancel(); if (alive) failed(); });
    return () => {
      alive = false;
      request.cancel();
      painter?.destroy();
      painterRef.current = null;
      canvas.style.visibility = "hidden";
    };
  }, [layerKey, path]);

  return (
    <canvas
      ref={canvasRef}
      data-lightbox-layer="gpu"
      aria-hidden="true"
      className="pointer-events-none absolute max-w-none select-none"
      style={{ visibility: "hidden" }}
    />
  );
}
