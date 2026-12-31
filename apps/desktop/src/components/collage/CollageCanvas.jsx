import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { onGraphicsBack } from "../../graphicsLoss";
import { Z } from "../../ui";
import { useLayer, useOwnsKeys } from "../../ui/layers";
import { useTranslation } from "react-i18next";
import { localFileUrl } from "../../utils/format";
import { wheelZoomFactor } from "../../utils/wheelZoom";
import { isField, takeFocus } from "../editor/keys";
import { canvasToBlob } from "../editor/render/canvasHelpers";
import { roundRectPath } from "../editor/render/roundRect";
import { cellImageRect, computeCellRects, drawCollageCells, getPixelAlignedStrokeRect, uncoveredStrips } from "./collageRender";
import { exportCellImages } from "./collageExportSources";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
const SNAP_THRESHOLD = 8; // display px
// A gap narrower than this in the EXPORT is not one (float noise on a
// cover-fit edge); anything wider shows background in the file.
const GAP_TOLERANCE_EXPORT_PX = 0.5;
// The gap highlight is for the eye: a one-export-pixel strip on a 320px batch
// page would be invisible, so a strip is drawn at least this wide (display px).
const GAP_MIN_DISPLAY_PX = 3;

// The strips of a cell its image leaves uncovered, drawn so they can be seen:
// a warning fill with hatching, each strip at least a few pixels wide.
function drawUncovered(ctx, rect, strips, radius) {
  ctx.save();
  if (radius > 0) { roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius); ctx.clip(); }
  ctx.beginPath();
  for (const s of strips) {
    // Widen a thin strip into the cell, never past the cell's far edge.
    const w = s.w < GAP_MIN_DISPLAY_PX && s.w < rect.w ? Math.min(GAP_MIN_DISPLAY_PX, rect.w) : s.w;
    const h = s.h < GAP_MIN_DISPLAY_PX && s.h < rect.h ? Math.min(GAP_MIN_DISPLAY_PX, rect.h) : s.h;
    const x = s.x + s.w >= rect.x + rect.w - 0.01 ? rect.x + rect.w - w : s.x;
    const y = s.y + s.h >= rect.y + rect.h - 0.01 ? rect.y + rect.h - h : s.y;
    ctx.rect(x, y, w, h);
  }
  ctx.clip();
  ctx.fillStyle = "rgba(255, 70, 70, 0.55)";
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = 8;
  for (let d = -rect.h; d < rect.w; d += step) {
    ctx.moveTo(rect.x + d, rect.y);
    ctx.lineTo(rect.x + d + rect.h, rect.y + rect.h);
  }
  ctx.stroke();
  ctx.restore();
  // A ring around the whole cell: on a small page the strips alone are easy
  // to miss, the ring says which cell to look at.
  ctx.save();
  ctx.strokeStyle = "rgb(255, 70, 70)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  if (radius > 0) {
    roundRectPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, Math.max(0, radius - 1));
    ctx.stroke();
  } else {
    ctx.strokeRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
  }
  ctx.restore();
}

// Candidate sources for a cell, best first. The HD preview is generated
// lazily and patched in later; until it has actually decoded we keep
// drawing the thumbnail so the upgrade is a seamless swap, not a flash.
function getPreviewCandidates(item) {
  if (!item) return [];
  const out = [];
  for (const src of [
    item.preview_hd_path, item.image_preview_hd_path,
    item.preview_path, item.image_preview_path,
    item.image_path,
  ]) {
    if (src && !out.includes(src)) out.push(src);
  }
  return out;
}

function isReady(img) {
  return !!img && img.complete && img.naturalWidth > 0;
}

const CollageCanvas = forwardRef(function CollageCanvas(
  { images, template, canvasRatio, gap, padding, borderRadius, edgeBlend = 0, bgColor, exportWidth, className, mode = "single", highlightCell = -1, dimCell = -1, showGaps = false, sharedStates, onSwap, onReplace, onRemove, onCellDragOut, onSelectionChange, onSelectedStateChange, onCoverageChange },
  ref,
) {
  const { t } = useTranslation("collage");
  // The canvas's keys are the collage's: not while the picker, Settings or a
  // confirm is over it (ui/layers.js).
  const ownsKeys = useOwnsKeys();
  const canvasRef = useRef(null);
  const loadedImgsRef = useRef(new Map());
  // Per-image pan/zoom, keyed by image identity (not cell index) so the state
  // follows the photo through swaps, template changes and HD-preview patches.
  // Batch mode passes one shared Map to every page canvas, so a photo keeps
  // its pan/zoom when it is swapped onto another page.
  const localStatesRef = useRef(new Map()); // key -> { pan: {x,y}, zoom }
  const cellStatesRef = useRef(localStatesRef.current);
  cellStatesRef.current = sharedStates || localStatesRef.current;
  const isSharedRef = useRef(false);
  isSharedRef.current = !!sharedStates;
  const DEFAULT_STATE = () => ({ pan: { x: 0, y: 0 }, zoom: 1 });
  const stateKey = (item, i) => item?.asset_id || item?.image_path || `#${i}`;
  // Stable accessors (only touch refs) so effects can list them as deps.
  const getState = useCallback((i) => {
    const item = propsRef.current.images[i];
    return cellStatesRef.current.get(stateKey(item, i)) || DEFAULT_STATE();
  }, []);
  const setState = useCallback((i, next) => {
    const item = propsRef.current.images[i];
    cellStatesRef.current.set(stateKey(item, i), next);
  }, []);
  const rafRef = useRef(0);
  const dragRef = useRef(null);
  const [selectedIdx, setSelectedIdx] = useState(-1);
  const [snapGuides, setSnapGuides] = useState({ x: false, y: false });

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onSelectedStateChangeRef = useRef(onSelectedStateChange);
  onSelectedStateChangeRef.current = onSelectedStateChange;
  const onCoverageChangeRef = useRef(onCoverageChange);
  onCoverageChangeRef.current = onCoverageChange;
  // How many cells the last paint found not fully covered; -1 until the first
  // paint so the parent hears about a canvas as soon as it draws.
  const uncoveredCountRef = useRef(-1);

  // Emit selection changes to parent
  // Store latest props in refs so redraw/handlers always see current values
  const propsRef = useRef({ images, template, canvasRatio, gap, padding, borderRadius, edgeBlend, bgColor, exportWidth, highlightCell, dimCell, showGaps });
  propsRef.current = { images, template, canvasRatio, gap, padding, borderRadius, edgeBlend, bgColor, exportWidth, highlightCell, dimCell, showGaps };

  useEffect(() => {
    onSelectionChangeRef.current?.(selectedIdx);
    if (selectedIdx >= 0) {
      const state = getState(selectedIdx);
      onSelectedStateChangeRef.current?.({ pan: { ...state.pan }, zoom: state.zoom });
    }
  }, [selectedIdx, getState]);

  const emitSelectedState = useCallback(() => {
    if (selectedIdx < 0) return;
    const state = getState(selectedIdx);
    onSelectedStateChangeRef.current?.({ pan: { ...state.pan }, zoom: state.zoom });
  }, [selectedIdx, getState]);

  // Drop states for images no longer on this canvas (a shared store is owned
  // by the parent and pruned there); clamp selection.
  useEffect(() => {
    const count = template?.cells?.length || 0;
    if (!isSharedRef.current) {
      const live = new Set(images.slice(0, count).map((it, i) => stateKey(it, i)));
      for (const key of localStatesRef.current.keys()) {
        if (!live.has(key)) localStatesRef.current.delete(key);
      }
    }
    setSelectedIdx((current) => (current >= count ? -1 : current));
  }, [template, images]);

  // Best already-decoded image for a cell (HD if ready, else thumbnail…),
  // and the path it was loaded from.
  const getLoadedSource = useCallback((item) => {
    const map = loadedImgsRef.current;
    for (const src of getPreviewCandidates(item)) {
      const img = map.get(src);
      if (isReady(img)) return { src, img };
    }
    return null;
  }, []);
  const getLoadedImage = useCallback((item) => getLoadedSource(item)?.img || null, [getLoadedSource]);

  // paint() reads the latest props/selection through its render closure;
  // redraw / scheduleRedraw are the stable handles effects and handlers
  // list as deps, always dispatching to the newest paint.
  function paint() {
    const canvas = canvasRef.current;
    const { template: tmpl, gap: g, padding: p, borderRadius: br, edgeBlend: eb, bgColor: bg, images: imgs, exportWidth: ew, highlightCell: hl, dimCell: dim, showGaps: gaps } = propsRef.current;
    if (!canvas || !tmpl?.cells) return;

    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const displayW = canvas.clientWidth;
    const displayH = canvas.clientHeight;
    if (displayW === 0 || displayH === 0) return;

    const scale = displayW / (ew || 4096);

    const needW = Math.round(displayW * dpr);
    const needH = Math.round(displayH * dpr);
    if (canvas.width !== needW || canvas.height !== needH) {
      canvas.width = needW;
      canvas.height = needH;
    }
    const pixelScaleX = needW / displayW;
    const pixelScaleY = needH / displayH;
    ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0);

    ctx.fillStyle = bg || "#000000";
    ctx.fillRect(0, 0, displayW, displayH);

    const cellRects = computeCellRects(tmpl.cells, displayW, displayH, g * scale, (p || 0) * scale);

    const displayBr = br * scale;
    const displayBlend = (eb || 0) * scale;
    const loaded = cellRects.map((_, i) => getLoadedImage(imgs[i]));
    const cellStates = cellRects.map((_, i) => getState(i));
    drawCollageCells(ctx, {
      cells: tmpl.cells, cellRects, images: loaded, states: cellStates,
      gap: g * scale, borderRadius: displayBr, edgeBlend: displayBlend, pageW: displayW, pageH: displayH,
    });
    // Coverage is judged in export pixels (the display is this much smaller),
    // and the display geometry is the export's scaled, so one tolerance maps.
    const gapTolerance = GAP_TOLERANCE_EXPORT_PX * scale;
    let uncoveredCells = 0;
    for (let i = 0; i < cellRects.length; i++) {
      const rect = cellRects[i];
      const img = loaded[i];
      const state = cellStates[i];
      if (!img) {
        ctx.save();
        if (displayBr > 0) { roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, displayBr); ctx.clip(); }
        ctx.fillStyle = "rgba(255,255,255,0.04)";
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.restore();
      }
      // A cell its photo does not fill exports with background showing. A
      // photo still loading is not a gap: the cell is judged once it draws.
      if (img) {
        const strips = uncoveredStrips(rect, cellImageRect(img, rect, tmpl.cells[i], state.pan, state.zoom, g * scale, displayBlend), gapTolerance);
        if (strips.length) {
          uncoveredCells++;
          if (gaps) drawUncovered(ctx, rect, strips, displayBr);
        }
      }
      // Cross-page drag feedback: source cell dims, hovered target gets a ring.
      if (i === dim) {
        ctx.save();
        if (displayBr > 0) { roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, displayBr); ctx.clip(); }
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.restore();
      }
      if (i === hl) {
        ctx.save();
        const accentRaw = getComputedStyle(canvas).getPropertyValue("--accent-color").trim() || "210 160 90";
        const accent = accentRaw.replace(/\s+/g, ",");
        const ring = getPixelAlignedStrokeRect(rect, pixelScaleX, pixelScaleY, 3);
        const outerRadius = displayBr * ring.radiusScale;
        const strokeRadius = Math.max(0, outerRadius - ring.lineWidth / 2);

        // Draw drag feedback in backing-store pixels. This keeps every edge
        // the same physical thickness, including at fractional UI scales.
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = `rgba(${accent},0.18)`;
        roundRectPath(ctx, ring.outer.x, ring.outer.y, ring.outer.w, ring.outer.h, outerRadius);
        ctx.fill();

        ctx.strokeStyle = `rgb(${accent})`;
        ctx.lineWidth = ring.lineWidth;
        roundRectPath(ctx, ring.stroke.x, ring.stroke.y, ring.stroke.w, ring.stroke.h, strokeRadius);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Selection ring
    if (selectedIdx >= 0 && selectedIdx < cellRects.length) {
      const r = cellRects[selectedIdx];
      ctx.save();
      const accentRaw = getComputedStyle(canvas).getPropertyValue("--accent-color").trim() || "210 160 90";
      const accent = accentRaw.replace(/\s+/g, ",");
      ctx.strokeStyle = `rgb(${accent})`;
      ctx.lineWidth = 2;
      if (displayBr > 0) {
        roundRectPath(ctx, r.x + 1, r.y + 1, r.w - 2, r.h - 2, Math.max(0, displayBr - 1));
        ctx.stroke();
      } else {
        ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      }
      // Snap guides
      if (snapGuides.x || snapGuides.y) {
        ctx.strokeStyle = `rgba(${accent},0.7)`;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        if (snapGuides.x) {
          const cx = r.x + r.w / 2;
          ctx.beginPath();
          ctx.moveTo(cx, r.y);
          ctx.lineTo(cx, r.y + r.h);
          ctx.stroke();
        }
        if (snapGuides.y) {
          const cy = r.y + r.h / 2;
          ctx.beginPath();
          ctx.moveTo(r.x, cy);
          ctx.lineTo(r.x + r.w, cy);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (uncoveredCells !== uncoveredCountRef.current) {
      uncoveredCountRef.current = uncoveredCells;
      onCoverageChangeRef.current?.(uncoveredCells);
    }
  }

  const paintRef = useRef(paint);
  paintRef.current = paint;
  const redraw = useCallback(() => paintRef.current(), []);
  const scheduleRedraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      paintRef.current();
    });
  }, []);

  // Redraw on selection changes / guide changes / drag feedback
  useEffect(() => { scheduleRedraw(); }, [selectedIdx, snapGuides.x, snapGuides.y, highlightCell, dimCell, showGaps, scheduleRedraw]);
  useEffect(() => onGraphicsBack(scheduleRedraw), [scheduleRedraw]); // its canvas is blank

  // Load images. Only the best candidate per cell is fetched, but every
  // candidate stays "needed" so a thumbnail that is already decoded survives
  // the moment its HD sibling appears — the cell keeps drawing the thumbnail
  // until the HD image finishes decoding, then swaps in place.
  useEffect(() => {
    const map = loadedImgsRef.current;
    const needed = new Set();
    const load = (src) => {
      if (map.has(src)) return;
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.src = localFileUrl(src);
      el.onload = () => scheduleRedraw();
      map.set(src, el);
    };
    for (const item of images) {
      const candidates = getPreviewCandidates(item);
      if (!candidates.length) continue;
      for (const src of candidates) needed.add(src);
      const best = candidates[0];
      load(best);
      // A photo that just arrived (e.g. swapped in from another page) has no
      // decoded source here yet; the small thumbnail lands far sooner than the
      // HD render, so fetch it too and let HD replace it when ready.
      if (!isReady(map.get(best)) && candidates[1]) load(candidates[1]);
    }
    for (const key of map.keys()) {
      if (!needed.has(key)) map.delete(key);
    }
    scheduleRedraw();
    return () => { if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; } };
  }, [images, template, canvasRatio, gap, padding, borderRadius, edgeBlend, bgColor, exportWidth, scheduleRedraw]);

  // Hit test
  function hitTest(px, py) {
    const canvas = canvasRef.current;
    const { template: tmpl, gap: g, padding: p, exportWidth: ew } = propsRef.current;
    if (!canvas || !tmpl?.cells) return -1;
    const s = canvas.clientWidth / (ew || 4096);
    const rects = computeCellRects(tmpl.cells, canvas.clientWidth, canvas.clientHeight, g * s, (p || 0) * s);
    for (let i = rects.length - 1; i >= 0; i--) {
      const r = rects[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return i;
    }
    return -1;
  }

  // Pointer handlers
  const onSwapRef = useRef(onSwap);
  onSwapRef.current = onSwap;
  const onReplaceRef = useRef(onReplace);
  onReplaceRef.current = onReplace;
  const onRemoveRef = useRef(onRemove);
  onRemoveRef.current = onRemove;
  const onCellDragOutRef = useRef(onCellDragOut);
  onCellDragOutRef.current = onCellDragOut;
  const [ctxMenu, setCtxMenu] = useState(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const isBatch = mode === "batch";

    function cellRectAt(idx) {
      const { template: tmpl, gap: g, padding: p, exportWidth: ew } = propsRef.current;
      if (!tmpl?.cells) return null;
      const s = canvas.clientWidth / (ew || 4096);
      return computeCellRects(tmpl.cells, canvas.clientWidth, canvas.clientHeight, g * s, (p || 0) * s)[idx] || null;
    }

    function onPointerDown(e) {
      if (e.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const idx = hitTest(px, py);
      if (idx < 0) {
        if (!isBatch) setSelectedIdx(-1);
        return;
      }
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
      const state = getState(idx);
      dragRef.current = {
        idx,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPan: { x: state.pan.x, y: state.pan.y },
        moved: false,
        handedOff: false,
      };
      // Selection always follows the cell being interacted with — snap guides,
      // panel controls and slider all track the dragged cell, not whatever
      // was selected before.
      if (!isBatch && idx !== selectedIdx) setSelectedIdx(idx);
    }

    function onPointerMove(e) {
      const d = dragRef.current;
      if (!d || d.handedOff) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
      if (!d.moved) return;

      // Batch pages: dragging inside the cell pans; leaving the cell turns
      // the gesture into a swap, which the parent drives across pages. Undo
      // the partial pan so the photo snaps back, then hand off.
      if (isBatch) {
        const rect = canvas.getBoundingClientRect();
        const cell = cellRectAt(d.idx);
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const inside = cell && px >= cell.x && px <= cell.x + cell.w && py >= cell.y && py <= cell.y + cell.h;
        if (!inside) {
          d.handedOff = true;
          setState(d.idx, { ...getState(d.idx), pan: { ...d.startPan } });
          canvas.style.cursor = "grab";
          if (canvas.hasPointerCapture(d.pointerId)) canvas.releasePointerCapture(d.pointerId);
          redraw();
          onCellDragOutRef.current?.(d.idx, e);
          return;
        }
      }

      const state = getState(d.idx);
      let newPan = { x: d.startPan.x + dx, y: d.startPan.y + dy };

      // Snap to center (hold Shift to bypass)
      const useSnap = !e.shiftKey;
      let gx = false, gy = false;
      if (useSnap) {
        if (Math.abs(newPan.x) < SNAP_THRESHOLD) { newPan.x = 0; gx = true; }
        if (Math.abs(newPan.y) < SNAP_THRESHOLD) { newPan.y = 0; gy = true; }
      }
      if (!isBatch && (gx !== snapGuides.x || gy !== snapGuides.y)) setSnapGuides({ x: gx, y: gy });

      setState(d.idx, { ...state, pan: newPan });
      redraw();
    }

    function onPointerUp(e) {
      if (!dragRef.current) return;
      letGo(e);
      // The arrows are the photo's from here on. Not from the press: a number
      // that ends the typing of can move the cells, which the drag goes by.
      if (!isBatch) takeFocus(e);
    }

    function letGo(e) {
      const d = dragRef.current;
      dragRef.current = null;
      canvas.style.cursor = "grab";
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      if (d.handedOff) return;
      if (!isBatch) setSnapGuides({ x: false, y: false });

      if (!d.moved) {
        // Click → select (single mode only)
        if (!isBatch) setSelectedIdx(d.idx);
        return;
      }
      if (isBatch) return; // pan committed live

      // Released over a different cell → swap
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const targetIdx = hitTest(px, py);
      if (targetIdx >= 0 && targetIdx !== d.idx) {
        // Undo the live pan; states are keyed by image so they follow the swap.
        setState(d.idx, { ...getState(d.idx), pan: { x: d.startPan.x, y: d.startPan.y } });
        onSwapRef.current?.(d.idx, targetIdx);
      } else {
        // Dragged within same cell → keep selection on it
        if (selectedIdx === d.idx) emitSelectedState();
        else setSelectedIdx(d.idx);
      }
    }

    function onWheel(e) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      // Prefer selected cell so pinch zooms what the panel slider controls,
      // even if cursor drifts. Fall back to hit-test.
      const idx = !isBatch && selectedIdx >= 0 ? selectedIdx : hitTest(px, py);
      if (idx < 0) return;
      // Shift is the fine zoom, a quarter of the usual rate. macOS turns
      // shift + mouse wheel into a horizontal scroll, so read deltaX then.
      const factor = e.shiftKey && !e.ctrlKey
        ? wheelZoomFactor({ deltaY: e.deltaY || e.deltaX, deltaMode: e.deltaMode }, rect.height) ** 0.25
        : wheelZoomFactor(e, rect.height);
      const state = getState(idx);
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * factor));
      setState(idx, { ...state, zoom: newZoom });
      if (!isBatch) {
        // Auto-select the cell being pinched, so the slider tracks it
        if (idx !== selectedIdx) setSelectedIdx(idx);
        else emitSelectedState();
      }
      redraw();
    }

    function onContextMenu(e) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const idx = hitTest(px, py);
      if (idx >= 0) {
        setCtxMenu({ x: e.clientX, y: e.clientY, cellIndex: idx });
      }
    }

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
    };
  }, [template, gap, padding, exportWidth, selectedIdx, snapGuides.x, snapGuides.y, mode, getState, setState, emitSelectedState, redraw]);

  // Keyboard: arrows nudge selected cell pan, a pixel and with Shift ten, as in
  // the editor (useEditorKeys.js). Esc is the collage layer's: it deselects
  // through deselect() once nothing is open above the canvas.
  useEffect(() => {
    if (selectedIdx < 0) return;
    function onKey(e) {
      if (!ownsKeys()) return;
      // Arrows in the panel's number fields, on its sliders and on the list of
      // export presets are theirs, not the photo's.
      if (isField(e.target)) return;
      const step = e.shiftKey ? 10 : 1;
      let dx = 0, dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = -step;
      else if (e.key === "ArrowDown") dy = step;
      else return;
      e.preventDefault();
      const state = getState(selectedIdx);
      setState(selectedIdx, { ...state, pan: { x: state.pan.x + dx, y: state.pan.y + dy } });
      emitSelectedState();
      redraw();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIdx, ownsKeys, getState, setState, emitSelectedState, redraw]);

  // Export at target resolution + cell controls for panel
  useImperativeHandle(ref, () => ({
    // Cell index under a viewport point, or -1 (used for cross-page drops).
    hitTestClient(clientX, clientY) {
      const canvas = canvasRef.current;
      if (!canvas) return -1;
      const rect = canvas.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return -1;
      return hitTest(clientX - rect.left, clientY - rect.top);
    },
    setSelectedZoom(z) {
      if (selectedIdx < 0) return;
      setState(selectedIdx, { ...getState(selectedIdx), zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) });
      emitSelectedState();
      redraw();
    },
    centerSelected() {
      if (selectedIdx < 0) return;
      setState(selectedIdx, { ...getState(selectedIdx), pan: { x: 0, y: 0 } });
      emitSelectedState();
      redraw();
    },
    resetSelected() {
      if (selectedIdx < 0) return;
      setState(selectedIdx, DEFAULT_STATE());
      emitSelectedState();
      redraw();
    },
    deselect() {
      setSelectedIdx(-1);
    },
    async exportToBlob(targetWidth = 4096) {
      const { template: tmpl, canvasRatio: ratio, gap: g, padding: p, borderRadius: br, edgeBlend: eb, bgColor: bg, images: imgs } = propsRef.current;
      if (!tmpl?.cells) return null;
      const targetH = Math.round(targetWidth / (ratio || 1));
      const offscreen = document.createElement("canvas");
      offscreen.width = targetWidth;
      offscreen.height = targetH;
      // Opaque, like the JPEG it usually becomes: the PNG below then has no
      // alpha channel to carry into a PNG save.
      const ctx = offscreen.getContext("2d", { alpha: false });
      ctx.fillStyle = bg || "#000000";
      ctx.fillRect(0, 0, targetWidth, targetH);

      const displayW = canvasRef.current?.clientWidth || 800;
      const panScale = targetWidth / displayW;
      const cellRects = computeCellRects(tmpl.cells, targetWidth, targetH, g, p || 0);
      const map = loadedImgsRef.current;

      // Export wants the best source. If the HD image is still decoding, wait
      // for it (bounded) rather than silently exporting the thumbnail — or,
      // worse, an empty cell.
      const waitFor = (img, ms = 8000) => new Promise((resolve) => {
        if (isReady(img)) return resolve(true);
        const timer = setTimeout(() => resolve(false), ms);
        const done = () => { clearTimeout(timer); resolve(isReady(img)); };
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      });
      await Promise.all(imgs.slice(0, cellRects.length).map(async (item) => {
        const best = getPreviewCandidates(item)[0];
        const img = best ? map.get(best) : null;
        if (img && !isReady(img)) await waitFor(img);
      }));

      const loaded = cellRects.map((_, i) => getLoadedSource(imgs[i]));
      for (let i = 0; i < cellRects.length; i++) {
        // Silent degradation is what makes "some cells are blurry" so hard to
        // trace after the fact — leave a breadcrumb when a cell exports from
        // anything other than its best (HD) candidate.
        const img = loaded[i]?.img;
        const best = getPreviewCandidates(imgs[i])[0];
        if (img && best && map.get(best) !== img) {
          console.warn(`[Collage] cell ${i} exported from a lower-res source (${img.naturalWidth}x${img.naturalHeight}); best candidate not ready: ${best}`);
        }
      }
      const states = cellRects.map((_, i) => { const st = getState(i); return { pan: { x: st.pan.x * panScale, y: st.pan.y * panScale }, zoom: st.zoom }; });
      // A cell the on-screen image would leave short of pixels draws from the
      // photo's original instead, in the same place (collageExportSources).
      const started = performance.now();
      const sources = await exportCellImages({
        items: imgs.slice(0, cellRects.length),
        images: loaded.map((l) => l?.img || null),
        sourcePaths: loaded.map((l) => l?.src || null),
        cells: tmpl.cells, cellRects, states, gap: g, edgeBlend: eb || 0,
      });
      const readMs = Math.round(performance.now() - started);
      try {
        drawCollageCells(ctx, {
          cells: tmpl.cells, cellRects, images: sources.images, states,
          gap: g, borderRadius: br, edgeBlend: eb || 0, pageW: targetWidth, pageH: targetH,
        });
        // Lossless: the format is chosen after this, in the save dialog, and
        // saveImage encodes once to it (JPEG at 92). A JPEG here was encoded a
        // second time on save, and a PNG save kept its artifacts.
        const blob = await canvasToBlob(offscreen, "image/png");
        if (sources.fromOriginal.length) {
          console.info(`[Collage] ${targetWidth}x${targetH} export: cells ${sources.fromOriginal.join(", ")} drawn from originals (read in ${readMs} ms)`);
        }
        return blob;
      } finally {
        // A batch exports page after page: each page's originals and its
        // full-size canvas go before the next is drawn.
        sources.release();
        offscreen.width = 0;
        offscreen.height = 0;
      }
    },
  }), [selectedIdx, getState, setState, emitSelectedState, getLoadedSource, redraw]);

  // The cell menu is a layer over the collage (ui/layers.js): Escape closes
  // the menu, not the collage, and the arrows don't nudge under it.
  useLayer(!!ctxMenu, { kind: "popover", onEscape: () => setCtxMenu(null) });

  // Close context menu on click outside
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [ctxMenu]);

  return (
    <div className="relative h-full w-full">
      <canvas
        data-testid="collage-canvas"
        ref={canvasRef}
        className={className}
        style={{ cursor: "grab", touchAction: "none" }}
      />

      {ctxMenu && (
        <div
          data-testid="collage-cell-menu"
          className="fixed min-w-[120px] overflow-hidden rounded-lg border border-border/60 bg-chrome py-1 shadow-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y, zIndex: Z.dropdown }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="flex w-full items-center px-3 py-1.5 text-left text-[12px] text-text transition-colors hover:bg-hover"
            onClick={() => {
              const idx = ctxMenu.cellIndex;
              setCtxMenu(null);
              onReplaceRef.current?.(idx);
            }}
          >
            {t("replace")}
          </button>
          {onRemove && (
            <button
              type="button"
              className="flex w-full items-center px-3 py-1.5 text-left text-[12px] text-text transition-colors hover:bg-hover"
              onClick={() => {
                const idx = ctxMenu.cellIndex;
                setCtxMenu(null);
                onRemoveRef.current?.(idx);
              }}
            >
              {t("remove")}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export default CollageCanvas;
