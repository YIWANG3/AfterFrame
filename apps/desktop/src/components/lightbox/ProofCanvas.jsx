import { useEffect, useEffectEvent, useImperativeHandle, useRef } from "react";
import { graphicsBack, useGraphicsBack } from "../../graphicsLoss";
import { proofPixels } from "../../../shared/proof.mjs";
import { openPicture } from "./pictures";

// No more than a screen needs at Fit: every pixel is worked out here.
const LONG_EDGE = 2560;
// What the paper's table takes and gives.
const P3 = { colorSpace: "display-p3" };
// What is shown. Where the window is put together without a GPU, as this may be,
// Windows shows a Display P3 canvas's numbers as if they were sRGB's; so only a
// screen that has more than sRGB is given one. putImageData converts.
const shownIn = () => (matchMedia("(color-gamut: p3)").matches ? P3 : { colorSpace: "srgb" });

// A soft proof without a GPU: the picture, put on paper pixel by pixel when it
// loads and when the look changes. Moving and zooming only move the canvas.
export default function ProofCanvas({ ref, url, detailUrl, look, getView, getSize, onReady }) {
  const canvasRef = useRef(null);
  const pixelsRef = useRef(null);
  const backs = useGraphicsBack();

  function paint() {
    const canvas = canvasRef.current, view = getView(), size = getSize();
    if (!canvas || !view || !size) return;
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    canvas.style.transform = `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.scale})`;
    canvas.style.visibility = pixelsRef.current ? "visible" : "hidden";
  }

  function draw() {
    const canvas = canvasRef.current, pixels = pixelsRef.current;
    if (!canvas || !pixels) return;
    if (canvas.width !== pixels.width) canvas.width = pixels.width;
    if (canvas.height !== pixels.height) canvas.height = pixels.height;
    const shown = new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height, P3);
    proofPixels(shown.data, look);
    canvas.getContext("2d", shownIn()).putImageData(shown, 0, 0);
    paint();
  }
  const drawLatest = useEffectEvent(draw);
  const ready = useEffectEvent(() => onReady?.());
  useImperativeHandle(ref, () => ({ paint }));

  useEffect(() => {
    let alive = true;
    let request = null;
    pixelsRef.current = null;
    async function load() {
      for (const next of [url, detailUrl].filter(Boolean)) {
        request = openPicture(next);
        const [image] = await Promise.all([request.promise, graphicsBack()]);
        if (!alive) return;
        if (!image) continue;
        const scale = Math.min(1, LONG_EDGE / Math.max(image.width, image.height));
        const read = document.createElement("canvas");
        read.width = Math.max(1, Math.round(image.width * scale));
        read.height = Math.max(1, Math.round(image.height * scale));
        const context = read.getContext("2d", { ...P3, willReadFrequently: true });
        // White under what is transparent, which the paper then takes the place of.
        context.fillStyle = "#fff";
        context.fillRect(0, 0, read.width, read.height);
        context.imageSmoothingQuality = "high";
        context.drawImage(image.picture, 0, 0, read.width, read.height);
        pixelsRef.current = context.getImageData(0, 0, read.width, read.height, P3);
        request.cancel();
        drawLatest();
        ready();
      }
    }
    load().catch(() => {});
    return () => { alive = false; request?.cancel(); };
  }, [url, detailUrl, backs]);

  useEffect(() => { drawLatest(); }, [look]);

  return (
    <canvas
      ref={canvasRef}
      data-lightbox-layer="proof"
      data-proof-canvas="true"
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
      style={{ transformOrigin: "0 0", visibility: "hidden", willChange: "transform" }}
    />
  );
}
