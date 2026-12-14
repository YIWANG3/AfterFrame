// The stage's picture of the photo, drawn of the view usePlanView gives (R4's 丙 6). The
// layers go over it, in the DOM.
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
// anew (back from another tool) is drawn before it is seen. Panning moves the element.

import { useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState } from "react";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { loadMockupImage, mockupImageIfLoaded } from "../mockups";
import { artboardBacking, inSteps } from "../render/artboardBacking";
import { depthPlacement, drawDepthField } from "../render/depthProjection";
import { drawFramed, drawPhotoBacking } from "../render/drawView";

const RESIZE_SETTLE_MS = 150;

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

// The screen's pixels per CSS pixel. Another display, or a zoom of the page, changes
// them, and with the window left as large as it was nothing else says so.
function useDevicePixelRatio() {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const [, again] = useReducer((n) => n + 1, 0); // not the density: another render may have seen it first
  useEffect(() => {
    const query = window.matchMedia?.(`(resolution: ${dpr}dppx)`);
    if (!query) return undefined;
    query.addEventListener("change", again);
    return () => query.removeEventListener("change", again);
  }, [dpr]);
  return dpr;
}

/**
 * @param {object} p
 *   mode         "artboard" | "photo" (usePlanView's)
 *   rect         artboard: the artboard on screen; photo: the whole photo as it is turned,
 *                in the parent's px
 *   contentRect  artboard: the photo on screen
 *   view         usePlanView's { plan, draft, photo, camera, keys }
 *   palette      { key, ready, get() } the colours of a palette background (丙 9), given:
 *                not read off the draft. Asked for only where the background is made of
 *                them; until they are read nothing new is drawn (what is drawn comes in
 *                one step), and data-frame-background does not say "palette" yet
 *   hit          { onPointerDown, onDoubleClick, cursor }: it is what the photo is taken
 *                hold of by (the crop, sticker and AI tools); without it the pointer goes
 *                through
 *   stage        it is the stage's picture (data-plan-canvas, data-plan-tier), not the split
 *                tool's stand-in, nor the one hidden in it
 *   onDraw(ms)   told of each draw and how long it took
 *   ref          gets { canvas, mode, drawn() }, what is on the canvas, for the test api:
 *     drawn()  null before anything is; { mode, key, tier, lutId, width, height, settled }
 *              and in a frame `content` (the photo's rect on the canvas), without one `box`
 *              (the picture's part of the photo, fractions of it as it is turned)
 */
export default function PlanCanvas({ mode = "artboard", ref, ...props }) {
  return mode === "photo" ? <PhotoCanvas ref={ref} {...props} /> : <FramedCanvas ref={ref} {...props} />;
}

function FramedCanvas({ rect, contentRect, view, palette = null, stage = false, onDraw, ref }) {
  const canvasRef = useRef(null);
  const { plan, draft, camera } = view;
  const asset = camera?.asset ?? null;
  const image = useMockupImage(asset?.id);
  const usesPalette = !!palette && plan?.fill.bg?.mode === "palette";
  const waitsForPalette = usesPalette && !palette.ready;

  const dpr = useDevicePixelRatio();
  const photoRect = contentRect ?? rect;
  const backing = artboardBacking({ rect, contentRect: photoRect, dpr });
  // The photo goes where the layout has it on screen (backing.content), as its hit zone, the
  // depth map and the layers do, not on the file's whole px the plan rounds its place to:
  // on a photo of a few px those are several of the screen's apart. Until R5 puts them all
  // on the plan's. Where it is, then, is in what is drawn.
  const at = [
    inSteps(photoRect.x - rect.x, rect.width), inSteps(photoRect.y - rect.y, rect.height),
    inSteps(photoRect.width, rect.width), inSteps(photoRect.height, rect.height),
  ].join(",");
  const keys = {
    content: [view.keys.content, at, usesPalette ? palette.key : ""].join("|"),
    size: `${backing.W}x${backing.H}`,
  };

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
    const content = drawFramed(ctx, {
      plan, draft: photo, backing: { W, H }, content: backing.content,
      camera: asset && { asset, spec: camera.spec, image },
      palette: usesPalette ? palette.get() : undefined,
    });
    drawnRef.current = { keys, image, key: draft.key, tier: draft.tier, lutId: draft.lutId, content };
    onDraw?.(performance.now() - began);
  }

  // Its backing let go of once it is unmounted, not when it is collected: the split tool's
  // soft picture takes the stand-in's place on the stage just before the photo is drawn
  // whole, the largest draw there is (R4 plan 9). After this task, so that one mounted again
  // at once (StrictMode) keeps what it has drawn.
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
  }, []);
  const latest = useRef(null);
  useLayoutEffect(() => {
    latest.current = { draw, keys };
  });
  useLayoutEffect(() => {
    const drawn = drawnRef.current;
    if (drawn?.keys.content === keys.content && drawn.image === image) return;
    latest.current.draw();
  }, [keys.content, image]);
  useLayoutEffect(() => {
    const timer = setTimeout(() => {
      if (drawnRef.current?.keys.size !== latest.current.keys.size) latest.current.draw();
    }, RESIZE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [keys.size]);

  useImperativeHandle(ref, () => ({
    get canvas() { return canvasRef.current; },
    mode: "artboard",
    drawn() {
      const drawn = drawnRef.current;
      const canvas = canvasRef.current;
      if (!drawn || !canvas) return null;
      const { keys: now } = latest.current;
      return {
        mode: "artboard", key: drawn.key, tier: drawn.tier, lutId: drawn.lutId,
        width: canvas.width, height: canvas.height, content: drawn.content,
        settled: drawn.keys.content === now.content && drawn.keys.size === now.size,
      };
    },
  }), []);

  // By the screen's pixels, so that the canvas's lie on them one to one. A box between
  // them is moved to them edge by edge, one wider or narrower than the canvas more often
  // than not, and what is on it would be drawn a second time, softer.
  const snap = (v) => Math.round(v * dpr) / dpr;
  // What is around the photo is said only where there is any (a frame): the split tool's
  // stand-in of a photo without one has none.
  const fill = plan?.fill.drawn ? plan.fill : null;

  return (
    <canvas
      ref={canvasRef}
      data-frame-background={fill && !waitsForPalette ? fill.bg?.mode || "solid" : undefined}
      data-frame-mockup={fill && asset ? camera.spec.id : undefined}
      data-mockup-ready={fill && asset ? String(!!image) : undefined}
      data-plan-canvas={stage ? "true" : undefined}
      data-plan-tier={stage ? draft?.tier ?? undefined : undefined}
      className="pointer-events-none absolute block"
      style={{
        left: `${snap(rect.x)}px`, top: `${snap(rect.y)}px`,
        width: `${snap(rect.width)}px`, height: `${snap(rect.height)}px`,
      }}
    />
  );
}

function PhotoCanvas({ rect, view, hit = null, stage = false, onDraw, ref }) {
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
    style.left = `${rect.x + box.x * rect.width}px`;
    style.top = `${rect.y + box.y * rect.height}px`;
    style.width = `${box.w * rect.width}px`;
    style.height = `${box.h * rect.height}px`;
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
 *   turned; turn: { quarterTurns, flipX, flipY }; style: its box and the rest
 */
export function PlanDepthMap({ field, preview, turn, style }) {
  const canvasRef = useRef(null);
  const { quarterTurns = 0, flipX = false, flipY = false } = turn;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !field || !(preview?.w > 0 && preview?.h > 0)) return;
    const s1 = { w: preview.w, h: preview.h };
    const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY }), { s1 });
    canvas.width = frames.s2.w;
    canvas.height = frames.s2.h;
    drawDepthField(canvas.getContext("2d"), field, depthPlacement(field, s1), frames.M("S1", "S2"));
  }, [field, preview?.w, preview?.h, quarterTurns, flipX, flipY]);
  return <canvas ref={canvasRef} data-depth-map="true" className="pointer-events-none absolute block select-none" style={style} />;
}
