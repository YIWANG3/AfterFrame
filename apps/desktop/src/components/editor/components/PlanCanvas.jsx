// The stage's picture of the photo, drawn of the view usePlanView gives (R4's 丙 6). The
// layers go over it, on a canvas of their own (LayerCanvas, R5's C4).
//
// In a frame ("artboard"): the artboard, the background, the camera the photo plays back on,
// the photo's shadow and corners, and the photo, cut, straightened and graded, by the saved
// file's own function (drawView.drawFramed → composeArtboard), at the screen's pixel
// density. What is in it changes in one step, in the frame it changes in. While only its
// size on screen changes (a wheel, the window, the screen's pixel density) the canvas is
// stretched, and is drawn at the new size once that has been still for a moment.
//
// Without one ("photo"): the whole photo turned and mirrored, 1:1 of the picture it is drawn
// from (the preview, or the sharp raster of the crop, drawView.drawPhotoBacking); its box is
// that picture's part of the photo, the crop and the angle are the CSS's around it, and a
// zoom only moves the box. The picture and its box change in the same layout effect.
//
// Each is drawn in a layout effect of its own, keyed by what it shows: a canvas mounted
// anew (back from Crop or a page) is drawn before it is seen. Panning moves the element.

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { backgroundMode } from "../doc/canvasCommands";
import { UPRIGHT } from "../doc/photoDoc";
import { loadMockupImage, mockupImageIfLoaded } from "../mockups";
import { artboardBacking } from "../render/artboardBacking";
import { depthPlacement, drawDepthField } from "../render/depthProjection";
import { drawFramed, drawPhotoBacking } from "../render/drawView";
import { depthOnTarget } from "../render/planOnTarget";
import { onGraphicsBack } from "../../../graphicsLoss";
import { onLutsReplaced } from "../render/editedPicture";
import { loadStickers } from "../render/stickerPictures";
import { loadLayerFonts } from "../render/drawLayers";
import { textFace } from "../render/layerCompositor";
import { RESIZE_SETTLE_MS, layerDensityOf, parentCornerOf } from "../render/stageLattice";
import { WINDOW_LIMIT, artboardDeviceBox, windowCovers, windowOf, windowPutOff } from "../render/stageWindow";
import { useDevicePixelRatio } from "../state/useDevicePixelRatio";
import { testHooks } from "../../../testHooks";
import { fontLoaded } from "../fontFaces";

// The camera's picture, null until it has loaded; never another camera's.
function useMockupImage(id) {
  const [loaded, setLoaded] = useState(null); // { id, image }
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    loadMockupImage(id).then((image) => { if (alive) setLoaded({ id, image }); });
    return () => { alive = false; };
  }, [id]);
  return loaded && loaded.id === id ? loaded.image : mockupImageIfLoaded(id);
}

// A canvas's backing let go of once it is unmounted, not when it is collected, in the next
// task, so that one mounted again at once (StrictMode) keeps what it has drawn: the stage's
// photo (PlanCanvas) and its layers (LayerCanvas) alike (R5's C4b, audit R5D-10).
function useBackingReleased(canvasRef) {
  const releaseRef = useRef(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    clearTimeout(releaseRef.current);
    releaseRef.current = null;
    return () => {
      releaseRef.current = setTimeout(() => {
        if (!canvas) return;
        canvas.width = 0;
        canvas.height = 0;
      }, 0);
    };
  }, [canvasRef]);
}

/**
 * @param {object} p
 *   mode         "artboard" | "photo" (usePlanView's)
 *   rect         artboard: the artboard on screen; photo: the whole photo as it is turned,
 *                in the parent's px. In a frame the photo is where the plan puts it on the
 *                artboard (its place), as the stage's hit zone, depth map and layers are.
 *                An artboard's box on the export's lattice (stageBoxOf's, R5's C5b), W/dpr
 *                × H/dpr on the parent's px grid, is drawn W × H by the same rule: its
 *                plan's px, one to one on the screen's
 *   contentRect  artboard: the photo on screen, as the layout has it, where a plan of the
 *                photo alone is drawn (usePlanView's `alone`)
 *   view         usePlanView's { plan, draft, photo, camera, keys, under }: past its caps on the
 *                lattice the canvas is drawn of `under`, its window of the plan (R5's C6b-2)
 *   palette      { key, ready, get() } the colours of a palette background (丙 9), given:
 *                not read off the draft. Asked for only where the background is made of
 *                them; until they are read nothing new is drawn (what is drawn comes in
 *                one step), and data-frame-background does not say "palette" yet
 *   onPx         photo: what is on a whole px of the screen (onScreenPx): "photo", the corner
 *                of all of it, and its size; "window", that of the box it is in, which is
 *                turned by the photo's angle. What is on none is put to a part of a px
 *   hit          { onPointerDown, onDoubleClick, cursor }: it is what the photo is taken
 *                hold of by (Crop, the cut-out and repaint pages); without it the pointer goes
 *                through
 *   stage        it is the stage's picture (data-plan-canvas, data-plan-tier), not Split's
 *                stand-in, nor the one hidden in it
 *   size         artboard: the stage's size (the parent's css px), with the density what the
 *                parent's corner is read again by (as LayerCanvas's): the canvas is put at it
 *                from the screen's px before it, as LayerCanvas is (parentCornerOf)
 *   settled      artboard, R5's C5b: undefined, drawn at a new size once it has been still
 *                RESIZE_SETTLE_MS; false (a zoom, the stage's width not yet applied), not
 *                drawn at a new size, stretched; true, drawn at it at once
 *   onItsWay     artboard, on the stage, R5's C6d: a change on its way, no step yet (a panel's
 *                slider dragged, a number scrubbed or typed: useEditDocument's `onItsWay`); its
 *                window, where windowPutOff says, is not drawn till it is a step or what it
 *                shows has been still RESIZE_SETTLE_MS on the screen
 *   onDraw(ms)   told of each draw and how long it took
 *   ref          gets { canvas, mode, drawn() }, what is on the canvas, for the test api:
 *     drawn()  null before anything is; { mode, key, tier, lutId, width, height, settled }
 *              and in a frame `content` (the photo's rect on the canvas), without one `box`
 *              (the picture's part of the photo, fractions of it as it is turned); not
 *              settled while the prop `settled` is false
 */
export default function PlanCanvas({ mode = "artboard", ref, ...props }) {
  return mode === "photo" ? <PhotoCanvas ref={ref} {...props} /> : <FramedCanvas ref={ref} {...props} />;
}

function FramedCanvas({ rect: artboardRect, contentRect = null, view, palette = null, stage = false, size = null, settled, onItsWay = false, onDraw, ref }) {
  const canvasRef = useRef(null);
  const windowRef = useRef(null);
  const { plan, draft, camera } = view;
  const asset = camera?.asset ?? null;
  const image = useMockupImage(asset?.id);
  const usesPalette = !!palette && backgroundMode(plan?.fill.fill) === "palette";
  const waitsForPalette = usesPalette && !palette.ready;

  const dpr = useDevicePixelRatio();
  // A plan of the photo alone has nothing around it: it is the photo where the layout has it.
  const rect = view.alone && contentRect ? contentRect : artboardRect;
  // Past its caps the canvas is drawn smaller and stretched. On the lattice there (R5's C6b-2)
  // it is drawn of the plan at the photo's own size (`view.under`), at its own px within the
  // caps: the same at every width, so not drawn again for a zoom (the lattice's height, a px
  // more or less from one width to the next, would change its size by one).
  const under = view.under ?? view;
  const backing = view.under ? artboardBacking({ rect: { width: under.plan.size.w, height: under.plan.size.h } }) : artboardBacking({ rect, dpr });
  const full = [Math.max(1, Math.round(rect.width * dpr)), Math.max(1, Math.round(rect.height * dpr))];
  const stretched = backing.W !== full[0] || backing.H !== full[1];
  const paletteKey = usesPalette ? palette.key : "";
  const keys = {
    content: [under.keys.content, paletteKey].join("|"),
    size: `${backing.W}x${backing.H}`,
  };

  // The parent's corner from the screen's px before it (css px), read again only when the
  // stage's size or the density changes, as LayerCanvas's: not at each draw.
  const cornerKey = `${size?.width}x${size?.height}@${dpr}`;
  const [corner, setCorner] = useState({ x: 0, y: 0 });

  // The window (R5's C6, the plan's 2.13): on the stage, where the canvas is stretched past its
  // caps, what of the artboard is seen and a margin about it, on a canvas of its own over it
  // at the layer canvas's density, on the layer canvas's px (windowOf), of the view's plan: on
  // the lattice (an exact box) the file at its width, whatever the canvas's density. Drawn at
  // once for what it shows; for a size, when the canvas would be (`settled`); for a pan past
  // its margin, once that has been still RESIZE_SETTLE_MS. Meanwhile stretched and moved with
  // the artboard. Put off while a change is on its way from the panel where it is little
  // denser than the canvas under it (R5's C6d, windowPutOff): not drawn while the change
  // moves, and hidden while it shows what is no more, the canvas under it, drawn at each
  // change, seen; drawn at once when the change is a step (the drag let go of), in the commit
  // that makes it, or once what it shows has been still RESIZE_SETTLE_MS on the screen (a
  // pointer held still, a number typed in a field still focused: no step yet, and none known
  // to be coming).
  const underDensity = backing.W / rect.width;
  const want = stage && size && !view.alone && plan?.size && rect.width > 0 && rect.height > 0 ? windowOf({
    rect, corner, viewport: size, density: layerDensityOf(size, dpr), underDensity, stretched, always: !!rect.exact,
  }) : null;
  const putOff = windowPutOff(want, underDensity, onItsWay);
  const winKeys = want && { content: [view.keys.content, paletteKey].join("|"), size: `${want.box.width}x${want.box.height}@${want.density}` };

  // What drawFramed draws of a view (`of`): its plan, the photo, its camera and the palette's
  // colours.
  const frameOf = (of, photo) => ({
    plan: of.plan, draft: photo, camera: asset && { asset, spec: of.camera.spec, image }, palette: usesPalette ? palette.get() : undefined,
  });

  const drawnRef = useRef(null); // what is on the canvas: { keys, image, key, tier, lutId, content }
  function draw() {
    const canvas = canvasRef.current;
    const began = performance.now();
    if (waitsForPalette) return;
    const photo = draft?.get();
    if (!canvas || !plan?.size || !photo?.width || !(rect.width > 0 && rect.height > 0)) return;
    const { W, H } = backing;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const content = drawFramed(ctx, { ...frameOf(under, photo), backing: { W, H } });
    drawnRef.current = { keys, image, key: draft.key, tier: draft.tier, lutId: draft.lutId, content };
    onDraw?.(performance.now() - began);
  }

  // What is on the window's canvas: { canvas, keys, image, win (its rect of the artboard's px),
  // box (the artboard's px it was drawn for), density }; and its box on the parent (css px).
  const winDrawnRef = useRef(null);
  const winCssRef = useRef(null);
  // What of the window is not drawn for now: null (nothing, or nothing of it seen), else
  // "content", "size" (or never on this canvas) or "place" (a pan past its margin).
  function windowStale() {
    if (!want?.seen) return null;
    const drawn = winDrawnRef.current;
    if (!drawn || drawn.canvas !== windowRef.current) return "size";
    if (drawn.keys.content !== winKeys.content || drawn.image !== image) return "content";
    if (drawn.keys.size !== winKeys.size) return "size";
    return windowCovers(drawn.win, want.seen) ? null : "place";
  }
  // The plan from the window's corner on the artboard as large as its box: drawFramed under a
  // translate only (its shadows and blur are the canvas's px whatever its transform), making
  // no canvas past the one under it may be (WINDOW_LIMIT).
  function drawWindow() {
    const canvas = windowRef.current;
    const began = performance.now();
    if (!canvas || !want?.seen || waitsForPalette) return;
    const photo = draft?.get();
    if (!plan?.size || !photo?.width) return;
    const { box, x, y, width, height } = want;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(1, 0, 0, 1, -x, -y);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    drawFramed(ctx, { ...frameOf(view, photo), backing: { W: box.width, H: box.height }, limit: WINDOW_LIMIT });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    winDrawnRef.current = { canvas, keys: winKeys, image, win: { x, y, width, height }, box, density: want.density };
    placeWindow();
    onDraw?.(performance.now() - began, "window");
  }
  // Where the window's canvas goes: its rect of the box it was drawn for, put on the artboard's
  // box now (each side by its own, as the canvas under it is stretched over it, and LayerCanvas);
  // and hidden while it is put off with what is no more on it (R5's C6d).
  function placeWindow() {
    const canvas = windowRef.current;
    if (!canvas || !want) return;
    canvas.style.display = putOff && windowStale() ? "none" : "";
    const drawn = winDrawnRef.current?.canvas === canvas ? winDrawnRef.current : { win: want, box: want.box, density: want.density };
    const d = drawn.density;
    const box = artboardDeviceBox(rect, corner, d);
    const [kx, ky] = [box.width / drawn.box.width, box.height / drawn.box.height];
    const css = {
      left: corner.x + (box.x + drawn.win.x * kx) / d, top: corner.y + (box.y + drawn.win.y * ky) / d,
      width: (drawn.win.width * kx) / d, height: (drawn.win.height * ky) / d,
    };
    winCssRef.current = css;
    for (const side of ["left", "top", "width", "height"]) canvas.style[side] = `${css[side]}px`;
  }

  // Its backing let go of once it is unmounted, not when it is collected: the split tool's
  // soft picture takes the stand-in's place on the stage just before the photo is drawn
  // whole, the largest draw there is (R4 plan 9).
  useBackingReleased(canvasRef);
  const latest = useRef(null);
  useLayoutEffect(() => {
    latest.current = { draw, keys, settled, drawWindow, windowStale, want };
  });
  useLayoutEffect(() => {
    const parent = canvasRef.current?.parentElement?.getBoundingClientRect();
    const c = parent ? parentCornerOf(parent, dpr) : { x: 0, y: 0 };
    setCorner((was) => (was.x === c.x && was.y === c.y ? was : c));
  }, [cornerKey, dpr]);
  useLayoutEffect(() => {
    const drawn = drawnRef.current;
    if (drawn?.keys.content === keys.content && drawn.image === image) return;
    latest.current.draw();
  }, [keys.content, image]);
  // At a new size: once it has been still, or as `settled` says. Not twice: a settle that
  // brings a new plan has been drawn by the effect above, with its size.
  useLayoutEffect(() => {
    if (settled === false) return undefined;
    const atSize = () => {
      if (drawnRef.current?.keys.size !== latest.current.keys.size) latest.current.draw();
    };
    if (settled === true) {
      atSize();
      return undefined;
    }
    const timer = setTimeout(atSize, RESIZE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [keys.size, settled]);
  // The window: what it shows at once; a size as the canvas's; a place once still (and a size
  // with nothing to say when it has settled); neither while `settled` is false. While it is put
  // off (R5's C6d) any of them once still, as a place: then at once when it no longer is. Its
  // own timer, cleared when it is taken down and at each change it is to show. Put off, still
  // is counted from two frames after the change, once it is on the screen, not from its
  // commit: where showing a change takes longer than RESIZE_SETTLE_MS (the canvas under it
  // drawn again at each, composited without the GPU: on a Mac in the window and compositing of
  // GitHub's Windows runners, 148 to 176 ms from a step's input to the next frame; on a runner
  // 184 #13g's steps read 164 to 198 ms apart, by the Mac's reading most of it the time to
  // show; 2026-12-18), the time a step takes to show would be read as the pointer held still,
  // and the window drawn at each step of a drag. A drag's next change comes in the frame after
  // (input is handled before a frame's callbacks), so while it moves the count never starts.
  const seenKey = want?.seen ? `${want.seen.x},${want.seen.y},${want.seen.width},${want.seen.height}` : "";
  const windowed = !!want;
  useLayoutEffect(() => {
    const stale = latest.current.windowStale();
    if (!stale || (stale !== "content" && settled === false)) return undefined;
    if (!putOff && (stale === "content" || (stale === "size" && settled === true))) {
      latest.current.drawWindow();
      return undefined;
    }
    let frame = null;
    let timer = null;
    const still = () => {
      timer = setTimeout(() => {
        if (latest.current.windowStale()) latest.current.drawWindow();
      }, RESIZE_SETTLE_MS);
    };
    if (putOff) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { frame = null; still(); }); });
    else still();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [winKeys?.content, image, winKeys?.size, seenKey, settled, windowed, putOff]);
  useLayoutEffect(() => {
    placeWindow();
  });

  useImperativeHandle(ref, () => ({
    get canvas() { return canvasRef.current; },
    mode: "artboard",
    drawn() {
      const drawn = drawnRef.current;
      const canvas = canvasRef.current;
      if (!drawn || !canvas) return null;
      const { keys: now, settled: stage, want: shown, windowStale: stale } = latest.current;
      // The window's box on the page (css px), whether it is drawn for now, and whether it is
      // hidden (put off, R5's C6d).
      const css = winCssRef.current;
      const parent = windowRef.current?.parentElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const win = shown && css && {
        x: parent.left + css.left, y: parent.top + css.top, width: css.width, height: css.height, settled: !stale() && stage !== false,
        hidden: windowRef.current?.style.display === "none",
      };
      return {
        mode: "artboard", key: drawn.key, tier: drawn.tier, lutId: drawn.lutId,
        width: canvas.width, height: canvas.height, content: drawn.content,
        settled: drawn.keys.content === now.content && drawn.keys.size === now.size && stage !== false && (!shown || win.settled),
        ...(shown && { window: win }),
      };
    },
  }), []);

  // By the screen's pixels, so that the canvas's lie on them one to one. A box between
  // them is moved to them edge by edge, one wider or narrower than the canvas more often
  // than not, and what is on it would be drawn a second time, softer. The corner where the
  // page has it, rounded to the screen's px (from the parent's corner, put on one by
  // `corner`), as LayerCanvas puts the output's box.
  const snap = (v) => Math.round(v * dpr) / dpr;
  const at = (v, c) => c + snap(v - c);
  // What is around the photo is said only where there is any (a frame): the split tool's
  // stand-in of a photo without one has none.
  const fill = plan?.fill.drawn ? plan.fill : null;

  return (
    <>
      <canvas
        ref={canvasRef}
        data-frame-background={fill && !waitsForPalette ? backgroundMode(fill.fill) || "solid" : undefined}
        data-frame-mockup={fill && asset ? camera.spec.id : undefined}
        data-mockup-ready={fill && asset ? String(!!image) : undefined}
        data-plan-canvas={stage ? "true" : undefined}
        data-plan-tier={stage ? draft?.tier ?? undefined : undefined}
        className="pointer-events-none absolute block"
        style={{
          left: `${at(rect.x, corner.x)}px`, top: `${at(rect.y, corner.y)}px`,
          width: `${snap(rect.width)}px`, height: `${snap(rect.height)}px`,
        }}
      />
      {want ? <WindowCanvas canvasRef={windowRef} /> : null}
    </>
  );
}

// The framed artboard's window's canvas (R5's C6), over the artboard's, under the layers: its
// backing let go of once it is unmounted (useBackingReleased), as the artboard's; placed and
// drawn by FramedCanvas.
function WindowCanvas({ canvasRef }) {
  useBackingReleased(canvasRef);
  return <canvas ref={canvasRef} data-plan-window="true" className="pointer-events-none absolute block" />;
}

function PhotoCanvas({ rect, view, onPx = null, hit = null, stage = false, onDraw, ref }) {
  const canvasRef = useRef(null);
  const { photo } = view;
  const key = view.keys.content;

  // What is on the canvas: { key, tier, lutId, box, fallback, of }, `of` the content key
  // it was drawn for.
  const drawnRef = useRef(null);
  const latest = useRef(null);
  latest.current = { key };
  // Drawn where what it shows has changed, and put where its picture lies, in one go: a
  // raster coming in changes the backing and the box in the same frame.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (photo && drawnRef.current?.of !== key) {
      const began = performance.now();
      // The raster can be gone by now (let go of with what it was cut for); the preview is not.
      const shown = drawPhotoBacking(canvas, photo) ? photo
        : photo.lower && drawPhotoBacking(canvas, { ...photo.lower, strength: photo.strength }) ? photo.lower : null;
      if (shown) {
        drawnRef.current = { of: key, key: shown.key, tier: shown.tier, lutId: photo.lutId, box: shown.box, fallback: shown !== photo };
        onDraw?.(performance.now() - began);
      }
    }
    const drawn = drawnRef.current;
    if (!drawn || !rect) return;
    const { box } = drawn;
    const { style } = canvas;
    const at = { x: rect.x + box.x * rect.width, y: rect.y + box.y * rect.height, width: box.w * rect.width, height: box.h * rect.height };
    // The browser puts an element's edges on whole px, and does not what a transform puts
    // elsewhere: a part of the photo (the sharp raster's), and any of it in a box that is turned.
    const exact = onPx === "window" || (onPx === "photo" && drawn.tier === "roi");
    const from = onPx === "window" ? { x: 0, y: 0 } : rect;
    style.left = `${exact ? from.x : at.x}px`;
    style.top = `${exact ? from.y : at.y}px`;
    style.width = `${exact ? canvas.width : at.width}px`;
    style.height = `${exact ? canvas.height : at.height}px`;
    style.transformOrigin = exact ? "0 0" : "";
    style.transform = exact ? `translate(${at.x - from.x}px, ${at.y - from.y}px) scale(${at.width / canvas.width}, ${at.height / canvas.height})` : "";
    if (stage) canvas.dataset.planTier = drawn.tier;
    else delete canvas.dataset.planTier;
  });

  useImperativeHandle(ref, () => ({
    get canvas() { return canvasRef.current; },
    mode: "photo",
    drawn() {
      const drawn = drawnRef.current;
      const canvas = canvasRef.current;
      if (!drawn || !canvas) return null;
      return {
        mode: "photo", key: drawn.key, tier: drawn.tier, lutId: drawn.lutId,
        width: canvas.width, height: canvas.height, box: { ...drawn.box },
        settled: drawn.of === latest.current.key, fallback: drawn.fallback,
      };
    },
  }), []);

  return (
    <canvas
      ref={canvasRef}
      data-plan-canvas={stage ? "true" : undefined}
      className={hit ? "absolute block select-none" : "pointer-events-none absolute block select-none"}
      style={hit ? { cursor: hit.cursor } : undefined}
      onPointerDown={hit?.onPointerDown}
      onDoubleClick={hit?.onDoubleClick}
    />
  );
}

/**
 * The depth map over the photo (Show depth map): where the masks have it, turned and
 * mirrored as the photo is, on a canvas of the preview's px. Drawn by the field's own
 * pixels, again only for another field, turn or mirror: not by the backing, nor by a zoom.
 * The caller puts it in the photo's box, where its window clips it (丙 8).
 * @param {object} p  field: the depth field; preview: the preview's size { w, h }, not
 *   turned; orient: how the photo is turned and mirrored, its geometry's { q, flop }; style:
 *   its box and the rest
 */
export function PlanDepthMap({ field, preview, orient: { q, flop }, style }) {
  const canvasRef = useRef(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !field || !(preview?.w > 0 && preview?.h > 0)) return;
    const s1 = { w: preview.w, h: preview.h };
    const frames = makeFrames({ ...UPRIGHT, orient: { q, flop } }, { s1 });
    canvas.width = frames.s2.w;
    canvas.height = frames.s2.h;
    drawDepthField(canvas.getContext("2d"), field, depthPlacement(field, s1), frames.M("S1", "S2"));
  }, [field, preview?.w, preview?.h, q, flop]);
  return <canvas ref={canvasRef} data-depth-map="true" className="pointer-events-none absolute block select-none" style={style} />;
}

// ── The layers (R5's C4) ──────────────────────────────────────────────────────

/** What the layer canvas falls back to (R5's plan, section 16), both on: without them the
 *  bench of R5's C4 did not meet its gates (12.2). `zoomTransform` (risk 1; G5, a wheel zoom
 *  1.0 to 1.1 ms an event over C0, 0.5 allowed): while a wheel zoom or a frame's slider
 *  changes the output's size, the stage's own size the same, the canvas is not drawn again
 *  but moved and stretched by CSS from where it was last drawn, and drawn once that has
 *  stopped. `holdTextResize` (risk 18; G15, a text with a shadow and a glow resized at the
 *  fit 1.6 ms an event over C0): a text with a shadow or a glow resized by its handle on the
 *  stage is drawn stretched until it has been still 150 ms, as a sticker with an outline or
 *  shadows is, and so is each of several texts resized at once, plain ones too; a plain text by
 *  itself, and a size set in a panel, are made at each size at once (the plan's 4.2 and 乙6).
 *  The editor's LayerCanvas has these; only a unit test gives it others
 *  (its `fallbacks`). */
export const LAYER_CANVAS_FALLBACKS = Object.freeze({ zoomTransform: true, holdTextResize: true });

// What makes a sticker's picture slow to make again: an outline, shadows, a glow (乙6); a
// text's: shadows, a glow (pressed under it; risk 18).
const hasEffects = (layer) => (layer.outlineWidth || 0) > 0 || !!layer.shadow || !!layer.glow;
const textHasEffects = (layer) => !!layer.shadow || !!layer.glow;

/**
 * The stage's layers, on one canvas over the whole stage (R5's plan 丙1, 4.1): the nodes
 * drawn by `compositor` (layerCompositor.js, the editor's own: kept while it is not
 * shown) where the output's box is on the stage, at the screen's density. Under the hit
 * boxes and the handles (TextCanvas), over the photo; the pointer goes through it.
 *
 * The canvas's corner is on a whole px of the screen (R5's plan 4.1). The output's box on it
 * is where the picture under it is: in a frame on whole px, corner and size, as
 * FramedCanvas puts the artboard (`wholePx`); else as it is given, a part of a px and all
 * (4.1; an unturned text goes on a whole px of this canvas all the same): the photo's edges
 * are on whole px (onScreenPx), those of what a crop keeps of it need not be. A node is drawn
 * as the file draws it on a target that size, and a pan moves it without making it again, nor
 * what is behind the subject (by whole px of the screen: an occluded picture after a pan
 * by a part of one is up to half a px from where one made there would be). Drawn in a layout
 * effect, in the commit the hit boxes move in, whenever what it shows changes; a change of
 * the stage's size changes the backing and draws again in the same effect.
 *
 * While the output's size changes (a wheel zoom, the window, a frame's slider) nothing is
 * made: the canvas is stretched by CSS from its last drawing (LAYER_CANVAS_FALLBACKS'
 * zoomTransform; with the window, the nodes are drawn from their pictures, stretched), and
 * made at the new size once it has been still for RESIZE_SETTLE_MS; so is a sticker with an
 * outline or shadows that is resized (乙6), and a text with a shadow or a glow, or one of
 * several, resized by a handle (`resizing`; holdTextResize). What else such a node shows
 * changed while it is held is made (the compositor's hold). A change of the screen's density
 * makes them again at once. A sticker whose
 * picture has not come is loaded (loadStickers, into `pictures`, the stage's own) and drawn
 * when it has, and so with its LUT, by each version of the LUT's file; the fonts' coming makes again what was made before its face had loaded.
 *
 * The text typed in (R5's C5, 4.3): its words as they are typed (the handle's draft(), the
 * compositor's draft) drawn at once, made whatever the budget, and the face of letters
 * typed that has not loaded loaded; its editor (`typedBox`, TextCanvas's) moved to where its
 * words are drawn, by the part of a px they were put on a whole px by (4.1), and the
 * output's box in a frame by. The draft is let go of once the text is no longer typed in
 * (`typed` another, or null: null too while it is taken out or hidden, its editor taken down
 * with it, TextCanvas's), or no longer among the nodes (the compositor's; R5's C7f): the
 * document's words drawn, which an editor put up again holds. From the moment it is typed in
 * until it no longer is, it is drawn without its shadow, glow and stroke (R5's C5c, as
 * Sketch: the compositor's `view.editing`, editedLook.js), in every drawing of it: held,
 * at a settle, on the export's lattice, behind the subject; with them again once it is not.
 *
 * @param {object} p
 *   compositor  createLayerCompositor's
 *   nodes       [{ id, layer, within? }], in the order they are drawn (drawablesOf's, and
 *               what is off the artboard: R5's 丙3)
 *   rect        the output's box on the stage (the parent's css px): what the layers' places
 *               are fractions of, as TextCanvas's imageRect
 *   size        the stage's size { width, height } (the parent's css px)
 *   depth       what hides the layers behind the subject, or null: { field, feather,
 *               placement, matrix, clip, planSize } (the plan's masks.depth: its matrix and
 *               clip in the plan's px)
 *   wholePx     the output's box put on whole px of the screen (in a frame), or not
 *   typed       the id of the text typed in (TextCanvas's editor), or null: drawn in its
 *               edited look (the compositor's view.editing) while it is
 *   typedBox    a ref to the element its editor is placed by, or null: moved (its CSS
 *               `translate`) to where its words are drawn
 *   resizing    the ids of the layers resized by a handle on the stage (TextCanvas), a Set, or
 *               null
 *   pictures    the stickers' pictures, path → image (the stage's stickerImageCache)
 *   settled     R5's C5b, the framed stage on the export's lattice: undefined, the output's
 *               size held while it changes and RESIZE_SETTLE_MS after; false (the stage's
 *               width not yet applied: a zoom), all of it held, nothing made; turned true,
 *               made at its size at once
 *   fallbacks   LAYER_CANVAS_FALLBACKS, or others in a unit test
 *   ref         gets { canvas, stats(), draft(id, text, from) }: stats() is
 *               getLayerCanvas's (`view`: the output's box as it is drawn, on the page, css
 *               px; `target`: that box as it was composed, in the canvas's px; not settled
 *               while `settled` is false); draft() the words typed in text
 *               `id` drawn now (null: the document's again; `from` as the compositor's
 *               setDraft has it)
 */
export function LayerCanvas({
  compositor, nodes, rect, size, depth = null, wholePx = false, typed = null, typedBox = null, resizing = null, pictures,
  settled, fallbacks = LAYER_CANVAS_FALLBACKS, ref,
}) {
  const canvasRef = useRef(null);
  const dpr = useDevicePixelRatio();
  // Where the canvas is put on its parent so its corner is on a whole px of the screen, and
  // how many of its px a css px is: { key, x, y, density, W, H }.
  const placeRef = useRef(null);
  // What was last drawn: { width, dpr, view, place (placeRef's key), density, what it showed
  // (nodes, depth, typed, wholePx), transformed: the CSS stretch { tx, ty, kx, ky } or null }.
  const drawnRef = useRef(null);
  // `settled` as the last draw had it: its turning true is the zoom's end (R5's C5b).
  const settledRef = useRef(settled);
  // The draw once what is held has been still (settle), the next frame's while there are
  // pictures still to make (frame), until when the output's size is held (zoomUntil), until
  // when it is panned (panUntil: the compositor's `panning`), and until when what heldNow
  // holds is (heldUntil: the settle draw is at the later of that and the compositor's
  // stillIn, one timer, R5's C6).
  const timers = useRef({ settle: null, frame: null, zoomUntil: 0, panUntil: 0, heldUntil: 0 });
  // When each node's size last changed, for those held while it does: id → [size, at].
  const sizes = useRef(new Map());
  const loading = useRef(new Set());

  function placeOf() {
    const canvas = canvasRef.current;
    const key = `${size.width}x${size.height}@${dpr}`;
    if (placeRef.current?.key === key) return placeRef.current;
    const parent = canvas.parentElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
    // Lower than the screen's past LAYER_CANVAS_PIXELS (stageLattice.js).
    const density = layerDensityOf(size, dpr);
    // The parent's corner from the screen's px before it, in css px.
    const { x, y } = parentCornerOf(parent, dpr);
    const W = Math.max(1, Math.ceil(size.width * density + 1));
    const H = Math.max(1, Math.ceil(size.height * density + 1));
    placeRef.current = { key, x, y, density, W, H };
    const { style } = canvas;
    style.left = `${x}px`;
    style.top = `${y}px`;
    style.width = `${W / density}px`;
    style.height = `${H / density}px`;
    return placeRef.current;
  }

  // The output's box on the canvas: in a frame its corner and size on whole px, as the
  // artboard's (artboardDeviceBox, the framed artboard's window's rule); else as the photo's.
  function viewOf(place) {
    const d = place.density;
    if (wholePx) return artboardDeviceBox(rect, place, d);
    return { x: (rect.x - place.x) * d, y: (rect.y - place.y) * d, width: Math.max(1e-3, rect.width * d), height: Math.max(1e-3, rect.height * d) };
  }

  function later(ms) {
    clearTimeout(timers.current.settle);
    timers.current.settle = setTimeout(() => {
      timers.current.settle = null;
      latest.current?.draw();
    }, ms);
  }
  function nextFrame() {
    if (timers.current.frame !== null) return;
    timers.current.frame = requestAnimationFrame(() => {
      timers.current.frame = null;
      latest.current.draw();
    });
  }

  // What is held now: all of it while the output's size changes, else the nodes whose size
  // changes (a sticker with an outline or shadows; a text with a shadow or a glow resized by
  // its handle, as risk 18 has it, and any of several resized at once). With no frame, while
  // the output moves (a pan: its corner has a part of a px), what is behind the subject is
  // drawn moved by whole px, and drawn made where it is RESIZE_SETTLE_MS after (R5's C4b).
  // While the stage's width is not yet applied (`settled` false) all of it is held and nothing
  // waited for: its turning true makes it at its size at once.
  function heldNow(view, now) {
    const last = drawnRef.current;
    const settles = settledRef.current === false && settled !== false;
    settledRef.current = settled;
    if (settled === false) return true;
    if (settles) timers.current.zoomUntil = 0;
    else if (last && last.dpr === dpr && last.width !== view.width) timers.current.zoomUntil = now + RESIZE_SETTLE_MS;
    const moved = last?.view && last.dpr === dpr && last.view.width === view.width && (last.view.x !== view.x || last.view.y !== view.y);
    if (!wholePx && moved) timers.current.panUntil = now + RESIZE_SETTLE_MS;
    const all = now < timers.current.zoomUntil;
    const held = new Set();
    let wait = Math.max(all ? timers.current.zoomUntil - now : 0, timers.current.panUntil - now);
    const seen = new Set();
    const several = resizing?.size > 1;
    for (const { id, layer } of nodes) {
      const sticker = layer.type === "image";
      if (layer.type === "shape" || !(sticker ? hasEffects(layer) : fallbacks.holdTextResize)) continue;
      seen.add(id);
      const now_ = sticker ? layer.scale : layer.fontSize;
      const had = sizes.current.get(id);
      if (!had) {
        sizes.current.set(id, [now_, -Infinity]);
        continue;
      }
      // At the stage's settle a sticker's size moves with the lattice (a frame's margins round
      // apart from one width to the next, by a hair): that is not a resize, and it is made at
      // its size at once with the rest, not held RESIZE_SETTLE_MS more.
      if (had[0] !== now_) sizes.current.set(id, [now_, settles ? -Infinity : now]);
      const at = sizes.current.get(id)[1];
      // A text only while a handle resizes it: a size set in a panel is made at once.
      if (now - at < RESIZE_SETTLE_MS && (sticker || (resizing?.has(id) && (several || textHasEffects(layer))))) {
        held.add(id);
        wait = Math.max(wait, RESIZE_SETTLE_MS - (now - at));
      }
    }
    for (const id of [...sizes.current.keys()]) if (!seen.has(id)) sizes.current.delete(id);
    timers.current.heldUntil = now + wait;
    if (wait > 0) later(wait);
    return all ? true : held.size ? held : null;
  }

  // `fresh`: what it shows has changed in a way none of its props says (a draft).
  function draw({ fresh = false } = {}) {
    const canvas = canvasRef.current;
    if (!canvas || !rect || !(size?.width > 0 && size.height > 0)) return;
    const place = placeOf();
    const view = viewOf(place);
    const now = performance.now();
    const hold = heldNow(view, now);
    const last = drawnRef.current;
    // Risk 1's fallback: while the output's size changes, the last drawing moved and
    // stretched to where the output is now (about its corner), and nothing drawn. Only when
    // nothing else it shows has changed: not the stage's size (the window: the canvas's css
    // box is another, and a drawing stretched to it would be stretched twice), nor the nodes,
    // the depth, the text typed in or its words (a frame's slider, a layer put in as the size
    // settles, a key: the last drawing has not got them). Those are drawn held.
    if (!fresh && hold === true && fallbacks.zoomTransform && last?.view && last.place === place.key && last.density === place.density
      && last.nodes === nodes && last.depth === depth && last.typed === typed && last.wholePx === wholePx) {
      // Each side by its own: in a frame the box is on whole px, its sides rounded each, as
      // the framed canvas's backing is stretched over it (R5's C5b: the two the same box).
      const kx = view.width / last.view.width;
      const ky = view.height / last.view.height;
      const [tx, ty] = [(view.x - last.view.x * kx) / place.density, (view.y - last.view.y * ky) / place.density];
      canvas.style.transformOrigin = "0 0";
      canvas.style.transform = `translate(${tx}px, ${ty}px) scale(${kx}, ${ky})`;
      drawnRef.current = { ...last, width: view.width, dpr, transformed: { tx, ty, kx, ky } };
      return;
    }
    if (canvas.style.transform) canvas.style.transform = "";
    if (canvas.width !== place.W || canvas.height !== place.H) {
      canvas.width = place.W;
      canvas.height = place.H;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const depthOn = depth && {
      field: depth.field, feather: depth.feather, placement: depth.placement, ...depthOnTarget(depth, depth.planSize, view.width, view.height),
    };
    // `now`: the clock the compositor's still rule counts by (R5's C6), this draw's.
    compositor.compose(ctx, nodes, {
      ...view, area: { x: 0, y: 0, width: canvas.width, height: canvas.height }, depth: depthOn, hold,
      panning: now < timers.current.panUntil, editing: typed, now,
    });
    const { queued, waiting, nodes: drawn, drafts, stillIn = 0, rasters, groupComposes } = compositor.stats();
    // A piece waits for what it needs to stand still (R5's C6), a group moved by a part of a
    // px to be still: drawn again once they are, or once what is held is no longer, the later
    // (`later` keeps one timer).
    if (stillIn > 0) later(Math.max(stillIn, timers.current.heldUntil - now));
    // Written down for a test that traces this canvas: the pictures and the groups' canvases
    // made so far, what was held (true: all), each node's size by id (a text's fontSize, a
    // sticker's scale), the words each text was drawn with (its draft's or its own), and
    // when, by the clock what is held is timed by.
    testHooks()?.layersComposed(canvas, () => ({
      rasters, groupComposes, held: hold === true ? true : hold ? [...hold] : null,
      sizes: Object.fromEntries(nodes.map(({ id, layer }) => [id, layer.type === "image" ? layer.scale : layer.fontSize ?? null])),
      texts: Object.fromEntries(nodes.filter(({ layer }) => layer.type === "text").map(({ id, layer }) => [id, drafts[id] ?? layer.text])),
      time: now,
    }));
    drawnRef.current = {
      width: view.width, dpr, view, place: place.key, density: place.density, nodes, depth, typed, wholePx, transformed: null,
    };
    placeTyped(drawn, view, place);
    if (queued > 0) nextFrame();
    for (const path of waiting) {
      if (!path || loading.current.has(path)) continue;
      loading.current.add(path);
      const done = () => {
        loading.current.delete(path);
        compositor.pictureLoaded(path);
        latest.current?.draw();
      };
      loadStickers([{ type: "image", src: path }], pictures).then(done, done);
    }
  }

  // The editor of the text typed in (typedBox's element) moved by as much as where its words
  // were drawn is from where the layout has them (the output's box at `rect`, the node's
  // place, its block about that): the part of a px an unturned text's block is put on a whole
  // px of the canvas by, and the output's box on whole px in a frame (R5's plan 4.1). Css px.
  function placeTyped(drawn, view, place) {
    const el = typedBox?.current;
    if (!el) return;
    const node = typed !== null ? drawn?.find(({ id }) => id === typed) : null;
    if (!node?.box || !node.at) {
      el.style.translate = "";
      return;
    }
    const d = place.density;
    const { box, at } = node;
    const dx = place.x + (box.x + box.width / 2) / d - (rect.x + ((at[0] - view.x) / view.width) * rect.width);
    const dy = place.y + (box.y + box.height / 2) / d - (rect.y + ((at[1] - view.y) / view.height) * rect.height);
    el.style.translate = `${dx}px ${dy}px`;
  }

  // The words typed in text `id` drawn now (null: its document's), and the face of their
  // letters loaded where it has not: the picture made in the face standing in made again
  // once it has (the compositor's fontsLoaded), as at loadingdone, which comes later.
  function draft(id, text, from) {
    if (text === null) compositor.clearDraft(id);
    else compositor.setDraft(id, text, from);
    draw({ fresh: true });
    const node = text !== null ? nodes.find((n) => n.id === id) : null;
    if (!node) return;
    const typedLayer = { ...node.layer, text };
    const face = textFace(typedLayer);
    if (fontLoaded(face.text, face.options)) return;
    loadLayerFonts([typedLayer]).then(() => {
      compositor.fontsLoaded();
      latest.current?.draw();
    });
  }

  const latest = useRef(null);
  useLayoutEffect(() => {
    latest.current = { draw, draft, settled };
  });
  // What was made before its face had loaded and whose face has come while it was not
  // shown (Crop, a page): let go of before it is first drawn, so that it is made again.
  // Fonts that come from then on: what was made before its face had is made again (only
  // that: a font menu's previews load fonts too). Listened for in the commit it is first
  // drawn in: from a passive effect, a face that came between that drawing and the effect
  // went unheard, and the picture drawn in the face standing in was kept.
  useLayoutEffect(() => {
    compositor.fontsLoaded();
    const fonts = typeof document !== "undefined" ? document.fonts : null;
    if (!fonts?.addEventListener) return undefined;
    const loaded = () => {
      compositor.fontsLoaded();
      latest.current?.draw();
    };
    fonts.addEventListener("loadingdone", loaded);
    return () => fonts.removeEventListener("loadingdone", loaded);
  }, [compositor]);
  // A LUT's file replaced: a picture drawn with it says it is pending again (editedPicture.js),
  // and is drawn as it is until its grade by the file there is by now has come.
  useLayoutEffect(() => onLutsReplaced(() => latest.current?.draw()), []);
  // Every canvas is blank (graphicsLoss.js), the compositor's too: all made again.
  useLayoutEffect(() => onGraphicsBack(() => {
    compositor.dispose();
    latest.current?.draw({ fresh: true });
  }), [compositor]);
  // The draft of a text no longer typed in let go of (one the document did not catch up
  // with: Esc, Crop, the text taken out while it is typed in, an agent's, its editor
  // with it: R5's C7f), before it is drawn (the effect below).
  useLayoutEffect(() => () => {
    if (typed !== null) compositor.clearDraft(typed);
  }, [typed, compositor]);
  // Drawn whenever what it shows changes: the nodes, the output's box, the stage, the
  // screen, the depth, the text typed in.
  const rectKey = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : "";
  useLayoutEffect(() => {
    latest.current.draw();
  }, [nodes, rectKey, size?.width, size?.height, dpr, depth, wholePx, typed, settled]);

  // Its backing let go of once it is unmounted (useBackingReleased), and its timers at once;
  // the compositor's pictures are the editor's, kept.
  useBackingReleased(canvasRef);
  useLayoutEffect(() => {
    const pending = timers.current;
    return () => {
      clearTimeout(pending.settle);
      pending.settle = null;
      if (pending.frame !== null) cancelAnimationFrame(pending.frame);
      pending.frame = null;
      placeRef.current = null;
      drawnRef.current = null;
    };
  }, []);

  useImperativeHandle(ref, () => ({
    get canvas() { return canvasRef.current; },
    draft(id, text, from = null) {
      latest.current?.draft(id, text, from);
    },
    stats() {
      const canvas = canvasRef.current;
      const place = placeRef.current;
      const drawn = drawnRef.current;
      if (!canvas || !place || !drawn) return null;
      const parent = canvas.parentElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const d = place.density;
      // A box on the canvas as css px of the page: where the canvas is now, stretched by CSS
      // or not.
      const { tx = 0, ty = 0, kx = 1, ky = 1 } = drawn.transformed ?? {};
      const onPage = (box) => box && box.width !== undefined && {
        x: parent.left + place.x + tx + (kx * box.x) / d, y: parent.top + place.y + ty + (ky * box.y) / d,
        width: (kx * box.width) / d, height: (ky * box.height) / d,
      };
      const stats = compositor.stats();
      const holding = timers.current.settle !== null || !!drawn.transformed;
      return {
        draws: stats.draws, rasters: stats.rasters, occlusionBuilds: stats.occlusionBuilds, groupComposes: stats.groupComposes,
        settled: stats.settled && !holding && latest.current?.settled !== false,
        view: onPage(drawn.view) || null, target: drawn.view ? { ...drawn.view } : null,
        width: canvas.width, height: canvas.height, dpr, density: d, bytes: stats.bytes, overBudget: stats.overBudget, drafts: stats.drafts,
        provisional: stats.provisional ?? 0, stillIn: stats.stillIn, transformed: !!drawn.transformed,
        // Past the cap (R5's C6; a compositor without `pieces` has none of these).
        pieces: stats.pieces, pieceBytes: stats.pieceBytes, standIns: stats.standIns, standInBytes: stats.standInBytes,
        margin: stats.margin, pieceRasters: stats.pieceRasters, standInRasters: stats.standInRasters,
        nodes: stats.nodes.map(({ id, box, drawn: on, density, occluded, piece, cut, covered, standIn, fits }) => ({
          id, box: onPage(box) || null, drawn: on, density: density ?? null, occluded, piece: onPage(piece), cut, covered, standIn, fits,
        })),
      };
    },
  }), [compositor, dpr]);

  return <canvas ref={canvasRef} data-layer-canvas="true" className="pointer-events-none absolute block select-none" />;
}
