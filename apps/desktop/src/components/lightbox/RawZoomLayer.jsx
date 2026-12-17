import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import api from "../../api";
import { localFileUrl } from "../../utils/format";
import { needsRawDetail } from "../lightboxView";
import LargeImageLayer from "./LargeImageLayer";
import { drawsOnGpu } from "./largeImage";

// A 100 MP decode can take seconds. Only one at a time, skipping any photos
// passed in the meantime. The editor's cache also covers a return to the photo.
let previous = Promise.resolve();

export default function RawZoomLayer({ ref, item, hdPath, hdRef, viewRef, viewportRef, size, controls }) {
  const { t } = useTranslation("nav");
  const [wanted, setWanted] = useState(false);
  const [path, setPath] = useState(undefined);
  const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState(false);
  const [gpuFailed, setGpuFailed] = useState(false);
  const gpuRef = useRef(null);
  const imageRef = useRef(null);
  const timer = useRef(null);
  const raw = item.image_path;
  const { width, height } = item.image_metadata || {};

  // Compare *display* pixels against the decoded HD (sometimes the base,
  // sometimes a late detail layer). Never start a render from a thumbnail.
  function paint() {
    const view = viewRef.current;
    if (!view) return;
    gpuRef.current?.paint();
    if (imageRef.current) {
      imageRef.current.style.transform = `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.scale})`;
    }
    clearTimeout(timer.current);
    const hd = hdRef.current;
    if (!needsRawDetail(width, height, hd, view.scale, window.devicePixelRatio)) {
      if (wanted) {
        setReady(false);
        setWanted(false);
        setPreview(false);
        // A drive may have been reconnected since the last attempt.
        setPath(undefined);
      }
    } else if (!wanted) {
      timer.current = setTimeout(() => setWanted(true), 220);
    }
  }

  useImperativeHandle(ref, () => ({ paint }));
  const update = useEffectEvent(paint);
  useEffect(() => {
    update();
    const resize = () => update();
    window.addEventListener("resize", resize);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("resize", resize);
    };
  }, [width, height, hdRef]);

  useEffect(() => {
    if (!wanted || path !== undefined) return undefined;
    let cancelled = false;
    previous = previous.then(async () => {
      if (cancelled) return;
      const result = await api.rawEditSource({ path: raw, hdPath, width, height, forZoom: true });
      if (!cancelled) setPath(result?.full ? result.path : null);
    }).catch(() => { if (!cancelled) setPath(null); });
    return () => { cancelled = true; };
  }, [wanted, raw, hdPath, width, height, path]);

  if (!wanted) return null;
  const full = ready && path && !preview;
  const loading = !ready && path !== null;
  const label = loading ? t("lightbox.rawLoading") : full ? t("lightbox.rawFull") : t("lightbox.rawPreview");
  const hint = !path ? (path === null ? t("lightbox.rawUnavailable") : label)
    : full ? t("lightbox.rawShowPreview") : t("lightbox.rawShowFull");
  return (
    <>
      {path && (
        <div className="pointer-events-none absolute inset-0" hidden={preview} data-lightbox-layer="raw">
          {!gpuFailed && drawsOnGpu(item, path, { renderedRaw: true }) ? (
            <LargeImageLayer
              ref={gpuRef} path={path} layerKey={path} viewportRef={viewportRef}
              getView={() => viewRef.current} getSize={() => size}
              onReady={() => setReady(true)} onFail={() => setGpuFailed(true)}
            />
          ) : (
            <img
              ref={imageRef} src={localFileUrl(path)} alt="" aria-hidden="true"
              draggable={false} decoding="async" className="absolute left-0 top-0 max-w-none select-none"
              style={{ width: size.width, height: size.height, transformOrigin: "0 0", visibility: ready ? "visible" : "hidden" }}
              onLoad={() => { paint(); setReady(true); }} onError={() => setPath(null)}
            />
          )}
        </div>
      )}
      {controls && createPortal(
        <button
          type="button" data-testid="lightbox-raw-detail"
          className="pointer-events-auto min-w-16 rounded-md bg-white/10 px-2 py-1 text-[11px] font-medium text-white/80 enabled:hover:bg-white/20 disabled:text-white/60"
          disabled={!ready || !path} aria-pressed={!!full} title={hint}
          // React bubbles portal events to the viewport, which would capture a drag.
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); setPreview((v) => !v); }}
        >
          {label}
        </button>, controls,
      )}
    </>
  );
}
