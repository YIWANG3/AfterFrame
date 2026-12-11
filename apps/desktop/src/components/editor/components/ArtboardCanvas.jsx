// The artboard in the live preview: the background, the camera the photo plays back
// on, the photo's shadow and corners, and the photo, cut, straightened and graded.
// Drawn by the saved file's own function (composeArtboard), at the preview's size
// and the screen's pixel density. The layers go over it.
//
// What is in it changes in one step, in the frame it changes in. While only its size
// on screen changes (a wheel, the window, the screen's pixel density) the canvas is
// stretched, and is drawn at the new size once that has been still for a moment.
// Panning moves the element.

import { useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState } from "react";
import { loadMockupImage, mockupById, mockupImageIfLoaded } from "../mockups";
import { artboardBacking, artboardKeys } from "../render/artboardBacking";
import { composeArtboard } from "../render/composeArtboard";
import { mockupRotation } from "../render/mockupLayout";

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

// `rect` and `contentRect` are the artboard and the photo on screen, `contentDims` the
// size the margins are laid out on (getContentDims); `bg`, `photoStyle` and `mockup`
// are the canvas's settings (`mockup` with its camera settled); `plain` is
// usePlainPreview's. `ref` gets { canvas, drawn() }, what is on the canvas, for the
// test api:
//   drawn()  { key, tier, lutId, width, height, content, settled }, null before
//            anything is: the plain preview drawn, the canvas's size, the photo's rect
//            on it, and whether it is as large and shows what was last asked of it
// `stage`: it is the stage's picture of the photo (data-plan-canvas, data-plan-tier, as
// the test api reads them), not the split tool's stand-in; `onDraw(ms)` is told of each
// draw and how long it took.
export default function ArtboardCanvas({ rect, contentRect, contentDims, bg, photoStyle, mockup, plain, stage = false, onDraw, ref }) {
  const canvasRef = useRef(null);
  const asset = mockupById(mockup?.id);
  const image = useMockupImage(asset?.id);
  // Held upright or not as the margins were laid out for it. By the size on screen,
  // which is not in whole pixels, a photo about as wide as high could go the other way.
  const camera = asset && { ...mockup, rotation: mockupRotation(asset, mockup, contentDims.width, contentDims.height) };

  const dpr = useDevicePixelRatio();
  const backing = artboardBacking({ rect, contentRect, dpr });
  const keys = artboardKeys({ rect, contentRect, backing, plainKey: plain.key, bg, photoStyle, mockup: camera });

  const drawnRef = useRef(null); // what is on the canvas: { keys, image, key, tier, lutId, content }
  function draw() {
    const canvas = canvasRef.current;
    const began = performance.now();
    const photo = plain.get();
    if (!canvas || !photo?.width || !(rect.width > 0 && rect.height > 0)) return;
    const { W, H, content } = backing;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    composeArtboard(ctx, {
      W, H, contentRect: content, short: Math.min(content.width, content.height), photo,
      bg, photoStyle, mockup: asset && { asset, spec: camera, image },
      palette: bg?.mode === "palette" ? plain.palette() : undefined,
    });
    drawnRef.current = { keys, image, key: plain.key, tier: plain.tier, lutId: plain.lutId, content };
    onDraw?.(performance.now() - began);
  }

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
    drawn() {
      const drawn = drawnRef.current;
      const canvas = canvasRef.current;
      if (!drawn || !canvas) return null;
      const { keys: now } = latest.current;
      return {
        key: drawn.key, tier: drawn.tier, lutId: drawn.lutId,
        width: canvas.width, height: canvas.height, content: drawn.content,
        settled: drawn.keys.content === now.content && drawn.keys.size === now.size,
      };
    },
  }), []);

  // By the screen's pixels, so that the canvas's lie on them one to one. A box between
  // them is moved to them edge by edge, one wider or narrower than the canvas more often
  // than not, and what is on it would be drawn a second time, softer.
  const snap = (v) => Math.round(v * dpr) / dpr;

  return (
    <canvas
      ref={canvasRef}
      data-frame-background={bg?.mode || "solid"}
      data-frame-mockup={asset ? mockup.id : undefined}
      data-mockup-ready={asset ? String(!!image) : undefined}
      data-artboard-tier={plain.tier ?? undefined}
      data-plan-canvas={stage ? "true" : undefined}
      data-plan-tier={stage ? plain.tier ?? undefined : undefined}
      className="pointer-events-none absolute block"
      style={{
        left: `${snap(rect.x)}px`, top: `${snap(rect.y)}px`,
        width: `${snap(rect.width)}px`, height: `${snap(rect.height)}px`,
      }}
    />
  );
}
