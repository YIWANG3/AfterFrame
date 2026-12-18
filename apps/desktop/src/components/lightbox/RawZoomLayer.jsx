import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import api from "../../api";
import { localFileUrl } from "../../utils/format";
import { needsRawDetail, rawRegion } from "../lightboxView";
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
  const [patch, setPatch] = useState(null);
  const patchRef = useRef(null);
  const gpuRef = useRef(null);
  const imageRef = useRef(null);
  const timer = useRef(null);
  const raw = item.image_path;
  const { width, height } = item.image_metadata || {};

  const { width: displayWidth, height: displayHeight } = size;

  function showFull() {
    setPatch(null);
    setReady(true);
  }

  // Compare *display* pixels against the decoded HD (sometimes the base,
  // sometimes a late detail layer). Never start a render from a thumbnail.
  function paint() {
    const view = viewRef.current;
    if (!view) return;
    gpuRef.current?.paint();
    if (patch && patchRef.current) {
      const visible = rawRegion(view, size, viewportRef.current);
      const covers = visible && visible.x >= patch.x && visible.y >= patch.y
        && visible.x + visible.w <= patch.x + patch.w && visible.y + visible.h <= patch.y + patch.h;
      patchRef.current.style.visibility = covers ? "visible" : "hidden";
      const left = view.tx + patch.x * view.scale, top = view.ty + patch.y * view.scale;
      patchRef.current.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${view.scale})`;
    }
    if (imageRef.current) {
      imageRef.current.style.transform = `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.scale})`;
    }
    clearTimeout(timer.current);
    const hd = hdRef.current;
    if (!needsRawDetail(width, height, hd, view.scale, window.devicePixelRatio)) {
      if (wanted) {
        setReady(false);
        setWanted(false);
        setPatch(null);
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
    let pending;
    previous = previous.then(async () => {
      if (cancelled) return;
      if (api.platform === "darwin" && api.has("rawZoomRegion")) {
        const bounds = { width: displayWidth, height: displayHeight };
        const region = rawRegion(viewRef.current, bounds, viewportRef.current, 160);
        if (region && region.w * region.h < displayWidth * displayHeight / 2) {
          pending = crypto.randomUUID();
          api.rawZoomRegion({ requestId: pending, assetId: item.asset_id, path: raw, ...bounds, ...region })
            .then((src) => { if (!cancelled && src) setPatch({ ...region, src }); })
            .catch(() => {}) // The regular full render is independent.
            .finally(() => { pending = null; });
        }
      }
      const result = await api.rawEditSource({ path: raw, hdPath, width, height, forZoom: true });
      if (!cancelled) {
        if (!result?.full) setPatch(null);
        setPath(result?.full ? result.path : null);
      }
    }).catch(() => { if (!cancelled) { setPatch(null); setPath(null); } });
    return () => {
      cancelled = true;
      if (pending) api.rawZoomRegion({ cancel: pending }).catch(() => {});
    };
  }, [wanted, raw, hdPath, width, height, path, item.asset_id, displayWidth, displayHeight, viewRef, viewportRef]);

  if (!wanted) return null;
  const full = ready && path && !preview;
  const loading = !ready && path !== null;
  const label = loading ? t("lightbox.rawLoading") : full ? t("lightbox.rawFull") : t("lightbox.rawPreview");
  const hint = !path ? (path === null ? t("lightbox.rawUnavailable") : label)
    : full ? t("lightbox.rawShowPreview") : t("lightbox.rawShowFull");
  return (
    <>
      {loading && patch && (
        <img ref={patchRef} data-lightbox-layer="raw-region" src={patch.src} alt="" draggable={false}
          onLoad={paint} className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
          style={{ width: patch.w, height: patch.h, transformOrigin: "0 0", visibility: "hidden" }} />
      )}
      {path && (
        <div className="pointer-events-none absolute inset-0" hidden={preview} data-lightbox-layer="raw">
          {!gpuFailed && drawsOnGpu(item, path, { renderedRaw: true }) ? (
            <LargeImageLayer
              ref={gpuRef} path={path} layerKey={path} viewportRef={viewportRef}
              getView={() => viewRef.current} getSize={() => size}
              onReady={showFull} onFail={() => setGpuFailed(true)}
            />
          ) : (
            <img
              ref={imageRef} src={localFileUrl(path)} alt="" aria-hidden="true"
              draggable={false} decoding="async" className="absolute left-0 top-0 max-w-none select-none"
              style={{ width: size.width, height: size.height, transformOrigin: "0 0", visibility: ready ? "visible" : "hidden" }}
              onLoad={() => { paint(); showFull(); }} onError={() => { setPatch(null); setPath(null); }}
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
