// Fingers on the lightbox's photo. Fitted: sideways steps to the next photo or
// the one before, down closes, a double tap zooms in. Zoomed: one finger
// moves it. Two fingers zoom, anywhere. A tap is the caller's.
//
// The pointers go by refs, not state: a move paints the photo, nothing else.

import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { clamp } from "../../utils/format";
import { DOUBLE_TAP_MS, TAP_MS, isDoubleTap, pinchView, settledView, swipeAxis, swipeOutcome } from "./touchGesture";

const LEAVE_MS = 150;
// A photo with nothing after it follows the finger this much.
const RESISTANCE = 0.28;

export default function useTouchGestures({
  enabled,
  viewportRef,
  viewRef,
  getSize,
  // The view the photo fits in (null before it has loaded).
  getFit,
  move,
  glideTo,
  // Stops a glide where it is.
  catchGlide,
  maxScale,
  canGoPrev,
  canGoNext,
  onStep,
  onClose,
  onTap,
}) {
  const pointersRef = useRef(new Map());
  // What the fingers now down are doing: { mode, from, t, view, ... }.
  const gestureRef = useRef(null);
  const lastTapRef = useRef(null);
  const tapTimerRef = useRef(0);
  const leaveTimerRef = useRef(0);
  // What the timers call, as it is by then.
  const latest = useRef(null);
  latest.current = { onStep, onTap };

  useEffect(() => () => {
    clearTimeout(tapTimerRef.current);
    clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = 0;
    pointersRef.current.clear();
    gestureRef.current = null;
    lastTapRef.current = null;
  }, [enabled]);

  function local(event) {
    const rect = viewportRef.current.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function isZoomed() {
    const fit = getFit();
    return Boolean(fit && viewRef.current && viewRef.current.scale > fit.scale + 0.001);
  }

  // Starts over from the fingers that are down now.
  function begin(t, mode = null) {
    const points = [...pointersRef.current.values()].slice(0, 2);
    gestureRef.current = points.length
      ? { mode: points.length === 2 ? "pinch" : mode, from: points, t, view: viewRef.current, zoomed: isZoomed() }
      : null;
  }

  function rest() {
    const fit = getFit();
    const view = viewRef.current;
    const size = getSize();
    if (!fit || !view || !size) return;
    if (view.scale <= fit.scale + 0.001) {
      if (Math.abs(view.tx - fit.tx) + Math.abs(view.ty - fit.ty) + Math.abs(view.scale - fit.scale) > 0.01) glideTo(fit);
      return;
    }
    const next = settledView(view, size, viewportRef.current.getBoundingClientRect());
    if (next.tx !== view.tx || next.ty !== view.ty) glideTo(next);
  }

  function zoomAt(point) {
    const fit = getFit();
    const view = viewRef.current;
    const size = getSize();
    if (!fit || !view || !size) return;
    if (view.scale > fit.scale + 0.001) { glideTo(fit); return; }
    const scale = clamp(Math.max(1, fit.scale * 2), fit.scale, maxScale);
    const ratio = scale / view.scale;
    glideTo(settledView(
      { scale, tx: point.x - ratio * (point.x - view.tx), ty: point.y - ratio * (point.y - view.ty) },
      size,
      viewportRef.current.getBoundingClientRect(),
    ));
  }

  function leave(outcome, dx) {
    const by = outcome === "next" ? 1 : -1;
    const width = viewportRef.current.getBoundingClientRect().width;
    const view = viewRef.current;
    if (view) glideTo({ ...view, tx: view.tx - dx - by * width });
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = 0;
      // At once: a photo the filmstrip has drawn loads before React would come
      // to the effects that make room for it.
      flushSync(() => latest.current.onStep?.(by));
    }, LEAVE_MS);
  }

  function onPointerDown(event) {
    if (!enabled || leaveTimerRef.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (pointersRef.current.size >= 2) return;
    // A captured pointer's moves and release come here wherever they happen.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* already gone */ }
    pointersRef.current.set(event.pointerId, local(event));
    clearTimeout(tapTimerRef.current);
    catchGlide();
    begin(event.timeStamp);
  }

  function onPointerMove(event) {
    const gesture = gestureRef.current;
    if (!gesture || !pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, local(event));
    const points = [...pointersRef.current.values()];
    if (gesture.mode === "pinch") {
      const fit = getFit();
      if (!fit || !gesture.view || points.length < 2) return;
      move(pinchView(gesture.view, gesture.from, points, { min: fit.scale * 0.6, max: maxScale }));
      return;
    }
    const dx = points[0].x - gesture.from[0].x;
    const dy = points[0].y - gesture.from[0].y;
    if (!gesture.mode) {
      const axis = swipeAxis(dx, dy);
      if (!axis) return;
      gesture.mode = gesture.zoomed ? "pan" : axis;
    }
    const { view } = gesture;
    if (!view) return;
    if (gesture.mode === "pan") move({ ...view, tx: view.tx + dx, ty: view.ty + dy });
    else if (gesture.mode === "x") move({ ...view, tx: view.tx + dx * ((dx < 0 ? canGoNext : canGoPrev) ? 1 : RESISTANCE) });
    else if (gesture.mode === "y") move({ ...view, ty: view.ty + (dy > 0 ? dy : dy * RESISTANCE) });
  }

  function release(event, cancelled) {
    const gesture = gestureRef.current;
    const point = pointersRef.current.get(event.pointerId);
    if (!point || !pointersRef.current.delete(event.pointerId)) return;
    if (!gesture) return;
    if (pointersRef.current.size) {
      // One finger of two lifted: the other one goes on moving the photo.
      begin(event.timeStamp, "pan");
      return;
    }
    gestureRef.current = null;
    if (cancelled) { rest(); return; }
    const dx = point.x - gesture.from[0].x;
    const dy = point.y - gesture.from[0].y;
    const ms = event.timeStamp - gesture.t;
    if (gesture.mode === "x" || gesture.mode === "y") {
      const width = viewportRef.current.getBoundingClientRect().width;
      const outcome = swipeOutcome({ axis: gesture.mode, dx, dy, ms, width });
      if (outcome === "close") { onClose?.(); return; }
      if ((outcome === "next" && canGoNext) || (outcome === "previous" && canGoPrev)) { leave(outcome, dx); return; }
      rest();
      return;
    }
    if (gesture.mode) { rest(); return; }
    if (ms > TAP_MS) return;
    const now = { ...point, t: event.timeStamp };
    if (isDoubleTap(lastTapRef.current, now)) {
      lastTapRef.current = null;
      zoomAt(point);
      return;
    }
    lastTapRef.current = now;
    // A second tap may follow: until it can't, this one is not yet a tap.
    tapTimerRef.current = setTimeout(() => latest.current.onTap?.(), DOUBLE_TAP_MS);
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (event) => release(event, false),
    onPointerCancel: (event) => release(event, true),
  };
}
