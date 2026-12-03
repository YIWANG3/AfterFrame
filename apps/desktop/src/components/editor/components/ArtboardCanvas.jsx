// The artboard in the live preview: the background, the camera the photo plays back
// on, the photo's shadow and corners, and the photo, cut, straightened and graded.
// Drawn by the saved file's own function (composeArtboard), at the preview's size
// and the screen's pixel density. The layers go over it.
//
// What is in it changes in one step, in the frame it changes in. While only its size
// on screen changes (a wheel, the window) the canvas is stretched, and is drawn at the
// new size once that has been still for a moment. Panning moves the element.

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { loadMockupImage, mockupById, mockupImageIfLoaded } from "../mockups";
import { artboardBacking, artboardKeys } from "../render/artboardBacking";
import { composeArtboard } from "../render/composeArtboard";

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

// `rect` and `contentRect` are the artboard and the photo on screen; `bg`,
// `photoStyle` and `mockup` are the canvas's settings (`mockup` with its camera
// settled); `plain` is usePlainPreview's. `ref` gets { canvas, drawn() }, what is on
// the canvas, for the test api:
//   drawn()  { key, tier, lutId, width, height, content, settled }, null before
//            anything is: the plain preview drawn, the canvas's size, the photo's rect
//            on it, and whether it is as large and shows what was last asked of it
export default function ArtboardCanvas({ rect, contentRect, bg, photoStyle, mockup, plain, ref }) {
  const canvasRef = useRef(null);
  const asset = mockupById(mockup?.id);
  const image = useMockupImage(asset?.id);

  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const backing = artboardBacking({ rect, contentRect, dpr });
  const keys = artboardKeys({ rect, contentRect, backing, plainKey: plain.key, bg, photoStyle, mockup });

  const drawnRef = useRef(null); // what is on the canvas: { keys, key, tier, lutId, content }
  function draw() {
    const canvas = canvasRef.current;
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
      bg, photoStyle, mockup: asset && { asset, spec: mockup, image },
      palette: bg?.mode === "palette" ? plain.palette() : undefined,
    });
    drawnRef.current = { keys, key: plain.key, tier: plain.tier, lutId: plain.lutId, content };
  }

  const latest = useRef(null);
  useLayoutEffect(() => {
    latest.current = { draw, keys };
  });
  useLayoutEffect(() => {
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

  return (
    <canvas
      ref={canvasRef}
      data-frame-background={bg?.mode || "solid"}
      data-frame-mockup={asset ? mockup.id : undefined}
      data-mockup-ready={asset ? String(!!image) : undefined}
      data-artboard-tier={plain.tier ?? undefined}
      className="pointer-events-none absolute block"
      style={{
        left: `${rect.x}px`, top: `${rect.y}px`,
        width: `${rect.width}px`, height: `${rect.height}px`,
      }}
    />
  );
}
