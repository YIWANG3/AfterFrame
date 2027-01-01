import { ChevronLeft, ChevronRight, Contrast, Flag, ImageOff, Info, Loader2, Minus, Monitor, Pencil, Pin, Plus, Star, X } from "lucide-react";
import { FlagOff } from "../ui/washedIcons";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { clamp, displaySize, fileName, localFileUrl, httpMediaUrl } from "../utils/format";
import { buildLightboxSources, opensOnThumbnail, resolveLightboxLogicalSize, viewBetween } from "./lightboxView";
import { WHEEL_ZOOM_STEP, wheelZoomFactor } from "../utils/wheelZoom";
import { needsOnDemandHd, useOnDemandHdPreview } from "../hooks/useOnDemandHdPreviews";
import { usePref } from "../hooks/usePref";
import useSlowPress from "../hooks/useSlowPress";
import { bool } from "../utils/prefs";
import VideoPlayer from "./VideoPlayer";
import api from "../api";
import { shortcutLabel, useShortcuts } from "../shortcuts/store";
import { Z } from "../ui";
import { LayerScope, useLayer } from "../ui/layers";
import AudioArtwork from "./AudioArtwork";
import { AuditionGlyph } from "./AuditionControl";
import { useAuditionStatus } from "./audioAudition";
import PreviewImage from "./PreviewImage";
import LargeImageLayer from "./lightbox/LargeImageLayer";
import ProofBar from "./lightbox/ProofBar";
import ProofIcon from "./lightbox/ProofIcon";
import ProofLayers from "./lightbox/ProofLayers";
import RawZoomLayer from "./lightbox/RawZoomLayer";
import Slideshow, { useSlideTimer } from "./lightbox/Slideshow";
import Tip from "./lightbox/Tip";
import { drawsOnGpu } from "./lightbox/largeImage";
import { DRAG_SLOP } from "./lightbox/stripMotion";
import useTouchGestures from "./lightbox/useTouchGestures";
import { reachesOut, scrolledView } from "./lightbox/trackpadSwipe";
import useTrackpadSwipe from "./lightbox/useTrackpadSwipe";
import usePhotoMotion from "./lightbox/usePhotoMotion";
import useProof from "./lightbox/useProof";
import PhotoStrip, { usePhotoStrip } from "./lightbox/PhotoStrip";
import { browserDecodesOriginal } from "../../shared/formats.mjs";
import { reducedMotion } from "../utils/spring";

const MAX_SCALE = 8;
const MIN_SCALE = 0.02;
const DETAIL_SETTLE_DELAY_MS = 180;
const CONTROLS_HIDE_DELAY_MS = 500;
const GLIDE = { duration: 200, easing: "cubic-bezier(.2, .7, .2, 1)", fill: "both" };

function OverlayButton({ children, className = "", ...props }) {
  return (
    <button
      type="button"
      className={[
        "flex h-10 w-10 items-center justify-center rounded-full bg-black/42 text-white/90 transition-colors hover:bg-black/58 hover:text-white",
        className,
      ].join(" ")}
      {...props}
    >
      {children}
    </button>
  );
}

// `tip`: what a press does now, where the name alone does not say.
function HeaderAction({ icon: Icon, label, tip = label, shortcut, isBusy = false, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={isBusy || undefined}
      {...props}
    >
      {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
      <Tip label={tip} shortcut={shortcut} />
    </button>
  );
}

// The bar at the top of the details sheet: a tap or a pull down puts it away.
function SheetGrip({ label, onClose }) {
  const startRef = useRef(null);
  // A pull ends in a click too.
  const pulledRef = useRef(false);
  return (
    <button
      type="button"
      className="lightbox-sheet-grip"
      aria-label={label}
      data-testid="lightbox-sheet-grip"
      onPointerDown={(event) => {
        startRef.current = event.clientY;
        pulledRef.current = false;
      }}
      onPointerMove={(event) => {
        if (startRef.current === null || event.clientY - startRef.current < 28) return;
        startRef.current = null;
        pulledRef.current = true;
        onClose?.();
      }}
      onPointerUp={() => { startRef.current = null; }}
      onPointerCancel={() => { startRef.current = null; }}
      onClick={() => { if (!pulledRef.current) onClose?.(); }}
    />
  );
}

function formatPercent(scale) {
  return `${Math.round(scale * 100)}%`;
}

const transformOf = ({ tx, ty, scale }) => `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;

// Bottom filmstrip (ported from the Photos-style demo D): a horizontal row of
// 50px thumbnails, the current one fully lit with a white ring, the rest at 55%.
// Only a window of ±STRIP_WINDOW items around the current index is rendered so
// a 5000-photo catalog does not mount 5000 <img>s; arrows / clicks move the window.
//
// It comes up from the bottom edge (index.css, .lightbox-filmstrip) already
// centred on its photo; only a step to another photo scrolls it, the ring
// going along with the photos (lightbox/stripMotion.js). Its
// thumbnails are there by then: those around the photo load at once, not when
// they come on screen, and from the grid's own URLs, which are still loaded.
const STRIP_WINDOW = 40;
const STRIP_EAGER = 24;
// A thumbnail and the gap after it.
const STRIP_THUMB = 50;
const STRIP_STEP = STRIP_THUMB + 3;
function Filmstrip({ items, index, onPick, hidden, motion }) {
  const ref = useRef(null);
  const startRef = useRef(null);
  const start = Math.max(0, index - STRIP_WINDOW);
  const end = Math.min(items.length, index + STRIP_WINDOW + 1);
  useLayoutEffect(() => {
    // Thumbnails came or went on the left: what is on the screen stays there.
    if (ref.current && startRef.current !== null) ref.current.scrollLeft -= (start - startRef.current) * STRIP_STEP;
    startRef.current = start;
  }, [start]);
  useLayoutEffect(() => {
    // Measured as a move begins. It may begin with the strip scrolled elsewhere.
    let first = 0;
    let middle = 0;
    let most = 0;
    let drift = 0;
    const thumbAt = () => first + (motion.index - startRef.current) * STRIP_STEP;
    const centred = () => clamp(thumbAt() - middle, 0, most);
    return motion.subscribe((what) => {
      const strip = ref.current;
      if (!strip?.firstElementChild) return;
      if (what === "start") {
        first = strip.firstElementChild.offsetLeft;
        middle = (strip.clientWidth - STRIP_THUMB) / 2;
        most = strip.scrollWidth - strip.clientWidth;
        drift = strip.scrollLeft - centred();
        return;
      }
      strip.toggleAttribute("data-moving", motion.moving);
      strip.style.setProperty("--ring", `${thumbAt()}px`);
      strip.scrollLeft = centred() + drift * motion.left;
    });
  }, [motion]);
  if (!items.length) return null;
  return (
    <div
      ref={ref}
      data-lightbox-control="bottom"
      className={[
        // Film look: sits 12px off the bottom edge, both ends fade to black so the
        // strip reads as a reel running under the frame rather than a hard row.
        "lightbox-filmstrip pointer-events-auto mb-3 flex h-16 shrink-0 items-center gap-[3px] overflow-x-auto px-12 [justify-content:safe_center] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "[-webkit-mask-image:linear-gradient(90deg,transparent,#000_56px,#000_calc(100%-56px),transparent)] [mask-image:linear-gradient(90deg,transparent,#000_56px,#000_calc(100%-56px),transparent)]",
        hidden ? "invisible" : "",
      ].join(" ")}
      onClick={(event) => event.stopPropagation()}
    >
      {items.slice(start, end).map((item, offset) => {
        const i = start + offset;
        // The catalog preview, or the file itself while there is none (a JPEG
        // shows at once). A file the browser can't decode (a TIFF whose
        // render failed) would otherwise draw Chromium's broken-image glyph.
        const src = item.preview_path || (browserDecodesOriginal(item.image_path) ? item.image_path : null);
        const on = i === index;
        return (
          <button
            key={item.asset_id || i}
            type="button"
            data-on={on ? "true" : "false"}
            onClick={() => onPick?.(i)}
            className={[
              "h-[50px] w-[50px] shrink-0 overflow-hidden rounded-[6px] bg-white/5 transition-opacity",
              on ? "lightbox-thumb-on opacity-100" : "opacity-55 hover:opacity-85",
            ].join(" ")}
            title={fileName(item.image_path) || item.stem}
          >
            {item.asset_type === "audio" ? (
              <AudioArtwork item={item} className="h-full w-full" fit="cover" eager={Math.abs(i - index) <= STRIP_EAGER} compact />
            ) : src ? (
              <PreviewImage
                src={localFileUrl(src, item.modified_time)}
                alt=""
                eager={Boolean(item.preview_path) && Math.abs(i - index) <= STRIP_EAGER}
                placeholderLabel={<ImageOff size={16} data-filmstrip-placeholder="true" />}
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-muted">
                <ImageOff size={16} data-filmstrip-placeholder="true" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// A track in the lightbox: its cover is the play / pause control and shows
// whether this is the track in the player. Only the cover takes the click.
function LightboxTrack({ item, title, onAudition }) {
  const { t } = useTranslation("nav");
  const status = useAuditionStatus(item.asset_id);
  const meta = item.image_metadata || {};
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 text-white" onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label={t("audio.toggle")} aria-pressed={status === "playing"} onClick={() => onAudition?.(item)}
        className="relative grid aspect-square h-[min(52vh,56vw,512px)] place-items-center overflow-hidden rounded-lg shadow-[0_24px_60px_rgb(0_0_0/0.5)]">
        <AudioArtwork item={item} className="absolute inset-0" />
        <AuditionGlyph status={status} size="lg" />
      </button>
      <div className="max-w-[min(56vw,512px)] text-center">
        <div className="truncate text-[15px] font-medium">{meta.title || item.stem || title}</div>
        {meta.artist ? <div className="mt-1 truncate text-[13px] text-white/60">{meta.artist}</div> : null}
      </div>
    </div>
  );
}

export default function Lightbox({
  open,
  items,
  currentIndex,
  deferDetail = false,
  catalogKey = null,
  proofMode,
  onToggleProof,
  onAudition,
  onEdit,
  onLeave = undefined, // the user closes it: before it has faded, which onClose is called after
  onClose,
  closeRef,
  // Escape leaves proof mode first.
  onEscape,
  onIndexChange,
  slideshow,
  onStartSlideshow,
  // The photo's details, docked on the right: the pane (a node the caller
  // builds), whether it is out, and the toggle. Without a pane there is no
  // button. The pane reserves space beside the preview.
  info = null,
  infoOpen = false,
  onToggleInfo,
  // Fingers (usePhoneLayout): gestures in place of the arrows and the zoom
  // row, a way back that is always there, and a tap shows and hides the bars.
  touch = false,
  // The details come up from the bottom, over the photo's lower half.
  sheet = false,
  // Set where there is no editor (a phone): hands the page to a computer.
  onPassOn,
  // What the photo opens as (hooks/useEditedFrom.js), of the one its details are read of.
  editedFrom = null,
}) {
  const { t } = useTranslation("nav");
  const { t: tInspector } = useTranslation("inspector");
  const [slow, press] = useSlowPress();
  // A surface layer (ui/layers.js) named for App's keys, which are the
  // lightbox's while it is the top layer. Escape typed in a field of the
  // details pane is the field's.
  const lightboxLayer = useLayer(open, {
    kind: "surface",
    name: "lightbox",
    z: Z.lightbox,
    escapeFromFields: false,
    onEscape: () => (onEscape ?? motion.close)(),
    // The zoom row's buttons and its 100 %, where there is that row.
    onZoom: (direction) => {
      if (!isPicture || onPassOn || proofMode || !viewRef.current) return;
      zoomFromCenter(direction ? viewRef.current.scale * WHEEL_ZOOM_STEP ** direction : 1);
    },
  });
  // The pills show the keys, which the user may have rebound.
  useShortcuts();
  const [controlsPinned, setControlsPinned] = usePref("lightbox.controlsPinned", false, bool);
  const [controlsRevealed, setControlsRevealed] = useState(false);
  const [monochrome, setMonochrome] = useState(false);
  const controlsHideTimerRef = useRef(null);
  const viewportRef = useRef(null);
  const imageRef = useRef(null);
  const detailImageRef = useRef(null);
  const rawZoomRef = useRef(null);
  const [zoomControls, setZoomControls] = useState(null);
  const gpuLayerRef = useRef(null);
  const proofLayersRef = useRef(null);
  const sliderRef = useRef(null);
  const scaleLabelRef = useRef(null);
  // The move that takes the photo to another view: { from, to, image, move, last, frame }.
  const glideRef = useRef(null);
  // Where the pointer was as it last moved a zoomed photo.
  const dragRef = useRef({ x: 0, y: 0 });
  // Where the button went down on a photo that fits, until the pointer moves off.
  const pressRef = useRef(null);
  const clickZoomedRef = useRef(false);
  const activePointerIdRef = useRef(null);
  const viewRef = useRef(null);
  const fitScaleRef = useRef(1);
  const paintFrameRef = useRef(0);
  const detailReadyRef = useRef(false);
  const detailVisibleRef = useRef(false);
  const detailSettleTimerRef = useRef(null);
  const canUseDetailRef = useRef(false);
  const logicalSizeRef = useRef(null);
  const activeAssetIdRef = useRef(null);
  const detailUrlRef = useRef(null);
  const isZoomedRef = useRef(false);
  // The asset whose every base source failed to load (loadState "error").
  const failedItemRef = useRef(null);
  const [naturalSize, setNaturalSize] = useState(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [loadState, setLoadState] = useState("loading");
  const [showLoadingText, setShowLoadingText] = useState(false);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [thumbnailRawId, setThumbnailRawId] = useState(null);
  // The original the GPU layer couldn't draw; an <img> shows it.
  const [gpuFailedUrl, setGpuFailedUrl] = useState(null);
  // H.264 proxy fallback for videos Chromium can't decode (e.g. 10-bit HEVC):
  // the clip it is for, and its file once that is made.
  const [proxy, setProxy] = useState(null);
  const proxiesInTheMaking = useRef(new Map());

  const clampedIndex = Math.max(0, Math.min(currentIndex, Math.max((items?.length || 1) - 1, 0)));
  const currentItem = items?.[clampedIndex] || null;
  // While paging, keep the base image moving. Drop the previous RAW demand
  // and wait to request detail until we know which photo the user kept.
  const thumbnail = currentItem?.image_preview_path || currentItem?.preview_path || currentItem?.raw_preview_path;
  const previewOnly = deferDetail && Boolean(thumbnail);
  const onDemandHd = useOnDemandHdPreview({
    current: currentItem,
    prefetch: [items?.[clampedIndex + 1], items?.[clampedIndex - 1]],
    // Even a RAW with no thumbnail should not block the next photo's
    // request in the sidecar. On release it can load HD as its base.
    enabled: open && !deferDetail,
    catalogKey,
  });
  // A RAW that came up on its thumbnail keeps it as the base while it is
  // open, whether the HD comes on keyup, on demand, or with a refreshed row
  // of the gallery. Replacing the base would leave a blank frame.
  const onThumbnail = opensOnThumbnail(currentItem, { previewOnly });
  const layerRawHd = onThumbnail || (thumbnailRawId != null && thumbnailRawId === currentItem?.asset_id);
  const { baseSources: sources, detailPath } = useMemo(
    () => buildLightboxSources(currentItem, { onDemandHd, layerRawHd }),
    [currentItem, onDemandHd, layerRawHd],
  );
  const imagePath = sources[sourceIndex] || null;
  const imageRevision = currentItem?.modified_time || currentItem?.image_metadata?.modified_time;
  const imageUrl = imagePath ? localFileUrl(imagePath, imageRevision) : null;
  const detailUrl = detailPath ? localFileUrl(detailPath, imageRevision) : null;
  const hasDetail = !previewOnly && Boolean(detailPath && detailPath !== imagePath);
  const rawHd = !previewOnly && currentItem?.asset_type === "raw" && currentItem.exists_on_disk !== false
    ? onDemandHd || currentItem.preview_hd_path || currentItem.image_preview_hd_path
    : null;
  // A photo's original is drawn on the GPU where it can be (Mac, Apple silicon,
  // a still picture the decoder takes); everything else, and one that turns
  // out not to be, is the detail <img>. Never both.
  const gpuDetail = hasDetail && detailUrl !== gpuFailedUrl && drawsOnGpu(currentItem, detailPath);
  const canUseDetail = hasDetail && !gpuDetail;
  // How the photo looks on the paper chosen, once there is one to draw it on;
  // until then, and with none, it is as it was.
  const proof = useProof({ active: open && proofMode && currentItem?.asset_type !== "audio" && currentItem?.asset_type !== "video", monochrome, layer: lightboxLayer });
  const { look } = proof;
  const isOnPaper = Boolean(look);
  // The preview that is drawn on paper: its <img> stays until then.
  const [onPaperUrl, setOnPaperUrl] = useState(null);
  activeAssetIdRef.current = currentItem?.asset_id || null;
  detailUrlRef.current = detailUrl;
  canUseDetailRef.current = canUseDetail;
  // Video: AVPlayer draws originals on macOS (including ProRes); other
  // platforms use Chromium and a compatibility proxy when needed. Bypass
  // the image zoom/pan machinery. Fall back to the poster <img>
  // below when the original is missing.
  const isVideo = currentItem?.asset_type === "video";
  const isAudio = currentItem?.asset_type === "audio";
  const isPicture = !isVideo && !isAudio;
  // The details come after the photo: the word for the one before is not this one's.
  const opensOriginal = !!editedFrom && editedFrom.assetId === currentItem?.asset_id
    && editedFrom.primary === "original" && editedFrom.canEditOriginal;
  const videoSrc = isVideo && currentItem?.exists_on_disk !== false ? currentItem?.image_path : null;
  const title = fileName(currentItem?.image_path) || currentItem?.stem || "Selected asset";

  // Reset the proxy when switching items, but not one this item asked for as it
  // came up, before this ran.
  useEffect(() => { setProxy((now) => (now?.assetId === currentItem?.asset_id ? now : null)); }, [currentItem?.asset_id]);
  const ownProxy = proxy && proxy.assetId === currentItem?.asset_id ? proxy : null;
  const proxySrc = ownProxy?.src || null;
  const proxyPending = !!ownProxy && !ownProxy.src;

  // A video's fullscreen button (macOS) fills the screen with the window.
  // Leaving the lightbox puts the window back as it was; stepping on to the
  // next clip doesn't.
  useEffect(() => {
    if (!open || api.platform !== "darwin" || !api.has("restoreVideoFullscreen")) return undefined;
    return () => { Promise.resolve(api.restoreVideoFullscreen()).catch(() => {}); };
  }, [open]);

  // On native decode failure (Chromium can't play this codec, or plays it with
  // no picture), transcode an H.264 proxy on demand and swap the <video>
  // source to it. That takes seconds: one that is done after stepping on is
  // not the next clip's, and back on its clip the same one is waited for.
  const requestVideoProxy = () => {
    if (!isVideo || ownProxy) return;
    const { asset_id: assetId, image_path: orig } = currentItem || {};
    if (!orig) return;
    setProxy({ assetId, src: null });
    const making = proxiesInTheMaking.current;
    if (!making.has(orig)) {
      making.set(orig, Promise.resolve(api.videoProxy(orig)).catch(() => null).finally(() => making.delete(orig)));
    }
    making.get(orig).then((src) => setProxy((now) => {
      if (now?.assetId !== assetId) return now;
      return src ? { assetId, src } : null;
    }));
  };

  const metaWidth = Number(currentItem?.image_metadata?.width || 0);
  const metaHeight = Number(currentItem?.image_metadata?.height || 0);
  // The header reads like the grid and the Inspector: as the photo shows, so an
  // upright shot stored as landscape pixels says portrait.
  const shownSize = displaySize(currentItem);
  const showInfo = Boolean(infoOpen && info && !proofMode);
  const showSheet = showInfo && sheet;
  const motion = usePhotoMotion({
    open, enabled: isPicture && !proofMode && !touch && !!currentItem,
    assetId: currentItem?.asset_id, catalogKey, showInfo, imageRef, closeRef, onClose,
    onLeave: () => { stopGlide(); photos.strip.finish(); onLeave?.(); },
  });
  // The photos before and after this one slide in beside it. A zoomed photo
  // leaves in place, as does one under fingers, which have a slide of their own.
  const slides = isPicture && !proofMode && !touch;
  const photos = usePhotoStrip({
    open, items, index: clampedIndex, item: currentItem, photo: slides, slide: !isZoomed,
    layer: lightboxLayer, stack: motion.stack, viewport: viewportRef,
    onStep: (way) => onIndexChange?.(clampedIndex + way),
    onRest: () => { if (!detailSettleTimerRef.current) revealDetail(); },
  });
  // A failed thumbnail can still be replaced by a RAW preview or
  // the complete gallery row. Give those the same time as a slow load.
  const waitingForSource = currentItem?.indexed || (needsOnDemandHd(currentItem) && onDemandHd === undefined);
  const unavailable = loadState === "error" || !imagePath;
  useSlideTimer({
    show: slideshow,
    assetId: currentItem?.asset_id,
    loadState: unavailable ? (waitingForSource ? "loading" : "error") : loadState,
    layer: lightboxLayer,
    root: motion.root,
  });
  // Fingers have their double tap.
  const canClickZoom = isPicture && !touch && loadState === "ready";
  // The native video surface sits above the DOM and needs its reserved space.
  const floatingControls = (touch || !controlsPinned) && !proofMode && isPicture;
  const canGoPrev = clampedIndex > 0;
  const canGoNext = clampedIndex < (items?.length || 0) - 1;

  function cancelControlsHide() {
    clearTimeout(controlsHideTimerRef.current);
    controlsHideTimerRef.current = null;
  }

  function hideControls() {
    cancelControlsHide();
    setControlsRevealed(false);
  }

  useEffect(() => {
    if (!open || !floatingControls) setControlsRevealed(false);
    else if (touch) setControlsRevealed(true);
    return cancelControlsHide;
  }, [open, floatingControls, touch]);

  function handleControlsPointerMove(event) {
    if (event.pointerType === "touch") return;
    const { currentTarget, clientX, clientY } = event;
    // On Windows the lightbox begins under the title bar.
    const { left: fromLeft, top: fromTop, bottom: windowBottom } = currentTarget.getBoundingClientRect();
    // A hidden bar is off the window (index.css): go by its place, not by where it is drawn.
    const placeOf = (control) => {
      if (control.tagName === "BUTTON") return control.getBoundingClientRect();
      const left = fromLeft + control.offsetLeft;
      const top = fromTop + control.offsetTop;
      return { left, top, right: left + control.offsetWidth, bottom: top + control.offsetHeight };
    };
    const controls = currentTarget.querySelectorAll(":scope > [data-lightbox-control]");
    // Measure the controls even while hidden so the photo can still receive
    // pointer events underneath. Treat the zoom row and filmstrip as one bar.
    const overControls = Array.from(controls).some((control) => {
      const { left, right, top, bottom } = placeOf(control);
      const hitBottom = control.dataset.lightboxControl === "bottom" ? windowBottom : bottom;
      return clientX >= left && clientX < right && clientY >= top && clientY < hitBottom;
    });
    if (overControls) {
      cancelControlsHide();
      if (!controlsRevealed) setControlsRevealed(true);
    } else if (controlsRevealed && controlsHideTimerRef.current === null) {
      // Give the pointer time to travel from a bar to a floating arrow.
      controlsHideTimerRef.current = setTimeout(hideControls, CONTROLS_HIDE_DELAY_MS);
    }
  }

  function syncZoomedState(nextScale) {
    const nextIsZoomed = nextScale > fitScaleRef.current + 0.001;
    if (nextIsZoomed === isZoomedRef.current) return;
    isZoomedRef.current = nextIsZoomed;
    setIsZoomed(nextIsZoomed);
  }

  function paintScaleControls(nextScale) {
    if (sliderRef.current) sliderRef.current.value = String(Math.log(clamp(nextScale, MIN_SCALE, MAX_SCALE)));
    if (scaleLabelRef.current) scaleLabelRef.current.textContent = formatPercent(nextScale);
  }

  function paintView() {
    const image = imageRef.current;
    const current = viewRef.current;
    if (!image || !current) return;
    const transform = transformOf(current);
    // A glide moves the preview itself, along with the layers below.
    if (!glideRef.current) image.style.transform = transform;
    // The detail layer only follows single-shot transforms (resize, reveal).
    // During continuous interaction it is hidden first, so the full-size
    // bitmap never gets resampled per wheel/drag frame.
    if (detailVisibleRef.current && detailImageRef.current) {
      detailImageRef.current.style.transform = transform;
    }
    gpuLayerRef.current?.paint();
    proofLayersRef.current?.paint();
    rawZoomRef.current?.paint();
    paintScaleControls(current.scale);
  }

  function applyView(nextView, { previewDuringMotion = false, immediate = false } = {}) {
    if (!nextView) return;
    stopGlide();
    if (previewDuringMotion) beginDetailInteraction();
    else preferDetail();
    viewRef.current = nextView;
    syncZoomedState(nextView.scale);
    if (immediate) {
      if (paintFrameRef.current) cancelAnimationFrame(paintFrameRef.current);
      paintFrameRef.current = 0;
      paintView();
    } else if (!paintFrameRef.current) {
      paintFrameRef.current = requestAnimationFrame(() => {
        paintFrameRef.current = 0;
        paintView();
      });
    }
    if (previewDuringMotion) settleDetailInteraction();
  }
  const canTurn = () => slides && !isZoomedRef.current;

  function hideDetail() {
    detailVisibleRef.current = false;
    if (detailImageRef.current) detailImageRef.current.style.visibility = "hidden";
  }

  function revealDetail() {
    const detailImage = detailImageRef.current;
    const current = viewRef.current;
    if (!detailImage || !detailReadyRef.current || !current || !canUseDetailRef.current) return;
    // Its first frame is a heavy one: once the photos have come to rest.
    if (photos.strip.moving || glideRef.current) return;
    detailImage.style.transform = imageRef.current?.style.transform || "";
    detailImage.style.visibility = "visible";
    detailVisibleRef.current = true;
  }

  function beginDetailInteraction() {
    if (detailSettleTimerRef.current) {
      clearTimeout(detailSettleTimerRef.current);
      detailSettleTimerRef.current = null;
    }
    if (detailVisibleRef.current) hideDetail();
  }

  function preferDetail() {
    if (detailSettleTimerRef.current) {
      clearTimeout(detailSettleTimerRef.current);
      detailSettleTimerRef.current = null;
    }
    if (!detailVisibleRef.current) revealDetail();
  }

  function settleDetailInteraction(delay = DETAIL_SETTLE_DELAY_MS) {
    if (!canUseDetailRef.current) return;
    if (detailSettleTimerRef.current) clearTimeout(detailSettleTimerRef.current);
    detailSettleTimerRef.current = setTimeout(() => {
      detailSettleTimerRef.current = null;
      revealDetail();
    }, delay);
  }

  function computeFit(width, height) {
    const viewport = viewportRef.current;
    if (!viewport || !width || !height) {
      return { scale: 1, tx: 0, ty: 0 };
    }
    const rect = viewport.getBoundingClientRect();
    const nextScale = Math.min(rect.width / width, rect.height / height, 1);
    return {
      scale: nextScale,
      tx: (rect.width - width * nextScale) / 2,
      ty: (rect.height - height * nextScale) / 2,
    };
  }

  function resetToFit(go = applyView) {
    if (!naturalSize) return;
    const fit = computeFit(naturalSize.width, naturalSize.height);
    fitScaleRef.current = fit.scale;
    go(fit);
  }

  // Whether the photo fits, or is on its way there: a click and a double-click
  // go by where it comes to rest, not by where the glide has it.
  const comesToFit = () => {
    const view = glideRef.current?.to ?? viewRef.current;
    return !view || view.scale <= fitScaleRef.current + 0.001;
  };

  const updateFitForLayout = useEffectEvent(() => {
    const size = logicalSizeRef.current;
    if (!viewportRef.current || !size) return;

    const nextFit = computeFit(size.width, size.height);
    // A photo on its way back to where it fits goes to where that is now.
    const current = glideRef.current?.to ?? viewRef.current;
    const wasAtFit = comesToFit();
    fitScaleRef.current = nextFit.scale;
    if (wasAtFit || current.scale < nextFit.scale) {
      applyView(nextFit, { immediate: true });
    }
  });

  // The pin leaves the stage as it is; the details pane takes its width.
  useLayoutEffect(() => {
    updateFitForLayout();
  }, [showInfo, showSheet]);

  // The original's <img> goes while the photo is on paper, and loads again after.
  useLayoutEffect(() => {
    detailReadyRef.current = false;
    detailVisibleRef.current = false;
  }, [isOnPaper]);

  // Zooming moves the preview layer first: the original's has to be rastered
  // again at the new scale before it can show, which holds the picture still
  // for half a second on a large photo.
  function zoomFromCenter(nextScale) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const current = viewRef.current;
    if (!current) return;
    const rect = viewport.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    const ratio = clampedScale / current.scale;
    applyView({
      scale: clampedScale,
      tx: cx - ratio * (cx - current.tx),
      ty: cy - ratio * (cy - current.ty),
    }, { previewDuringMotion: true });
  }

  // Read the current paging state when the asset changes. Releasing the
  // key on the same asset must not reset the view or its fallback index.
  const resetImageState = useEffectEvent(() => {
    stopGlide();
    pressRef.current = null;
    setNaturalSize(null);
    fitScaleRef.current = 1;
    viewRef.current = null;
    detailReadyRef.current = false;
    detailVisibleRef.current = false;
    if (detailSettleTimerRef.current) {
      clearTimeout(detailSettleTimerRef.current);
      detailSettleTimerRef.current = null;
    }
    logicalSizeRef.current = null;
    isZoomedRef.current = false;
    failedItemRef.current = null;
    setIsZoomed(false);
    setLoadState("loading");
    setShowLoadingText(false);
    setSourceIndex(0);
    setThumbnailRawId(onThumbnail ? currentItem.asset_id : null);
    activePointerIdRef.current = null;
    setDragging(false);
  });

  // Only show "Loading..." text after a delay to avoid flicker on fast loads
  useEffect(() => {
    if (loadState !== "loading") return;
    const timer = setTimeout(() => setShowLoadingText(true), 400);
    return () => clearTimeout(timer);
  }, [loadState]);

  // Reset image load state when current item changes
  useEffect(() => {
    if (!open) {
      setMonochrome(false);
      setThumbnailRawId(null);
      if (glideRef.current) cancelAnimationFrame(glideRef.current.frame);
      glideRef.current = null;
      if (paintFrameRef.current) cancelAnimationFrame(paintFrameRef.current);
      paintFrameRef.current = 0;
      if (detailSettleTimerRef.current) {
        clearTimeout(detailSettleTimerRef.current);
        detailSettleTimerRef.current = null;
      }
      activePointerIdRef.current = null;
      detailReadyRef.current = false;
      detailVisibleRef.current = false;
      return;
    }
    resetImageState();
  }, [open, currentItem?.asset_id, currentItem?.image_path, currentItem?.image_preview_path, currentItem?.raw_preview_path]);

  // The thumbnail can also come after the RAW was opened: one still importing.
  useEffect(() => {
    if (open && onThumbnail) setThumbnailRawId(currentItem.asset_id);
  }, [open, onThumbnail, currentItem?.asset_id]);

  // A RAW whose thumbnail is missing or corrupt shows the error until its HD
  // lands, on demand or with a refreshed row. There is no base view for the HD
  // to join as the detail layer, so it becomes the base instead.
  useEffect(() => {
    if (!rawHd || loadState !== "error") return;
    if (failedItemRef.current !== currentItem?.asset_id) return;
    const next = sources.indexOf(rawHd);
    if (next <= sourceIndex) return;
    setSourceIndex(next);
    setLoadState("loading");
  }, [rawHd, loadState, sources, sourceIndex, currentItem?.asset_id]);

  useEffect(() => () => {
    if (glideRef.current) cancelAnimationFrame(glideRef.current.frame);
    if (paintFrameRef.current) cancelAnimationFrame(paintFrameRef.current);
    if (detailSettleTimerRef.current) clearTimeout(detailSettleTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open || !naturalSize || typeof ResizeObserver === "undefined") return undefined;
    const viewport = viewportRef.current;
    if (!viewport) return undefined;

    let frame = null;
    const observer = new ResizeObserver(() => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        updateFitForLayout();
      });
    });

    observer.observe(viewport);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [naturalSize, open]);

  // A Mac's trackpad has the pinch to zoom with, so two fingers scrolling do
  // what they do in Photos.
  const scrolled = useTrackpadSwipe({
    open,
    photo: currentItem?.asset_id,
    canMove: () => {
      const rect = viewportRef.current?.getBoundingClientRect();
      return Boolean(rect && viewRef.current && logicalSizeRef.current) && reachesOut(viewRef.current, logicalSizeRef.current, rect);
    },
    pan: (event) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect || !viewRef.current || !logicalSizeRef.current) return;
      applyView(scrolledView(viewRef.current, logicalSizeRef.current, rect, event));
    },
    pull: motion.pull,
    letGo: motion.letGo,
    onDown: () => (onEscape ?? motion.close)(),
    onUp: () => { if (info && !showInfo && !proofMode) onToggleInfo?.(); },
    canTurn,
    strip: photos.strip,
    onWheel: zoomByWheel,
    onPinch: zoomByWheel,
    onHeld: () => ({ glide: glideRef.current, view: viewRef.current }),
  });

  // To where the pointer is: a mouse wheel's scroll, or a pinch, which comes as one too.
  // `seen`: how things were as it came. Where the same glide is still on, it goes on from there.
  function zoomByWheel(event, seen) {
    const current = seen?.glide && seen.glide === glideRef.current ? seen.view : viewRef.current;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || !current || !naturalSize) return;
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const factor = wheelZoomFactor(event, rect.height);
    const nextScale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(nextScale - current.scale) < 0.0001) return;
    const ratio = nextScale / current.scale;
    applyView({
      scale: nextScale,
      tx: mx - ratio * (mx - current.tx),
      ty: my - ratio * (my - current.ty),
    }, { previewDuringMotion: true });
  }
  const wheeled = useEffectEvent(scrolled);

  useEffect(() => {
    if (!open) return undefined;
    const viewport = viewportRef.current;
    if (!viewport) return undefined;

    function handleWheel(event) {
      event.preventDefault();
      wheeled(event);
    }

    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [naturalSize, open]);

  // Takes the photo to where it comes to rest: zoomed in on or back by a click,
  // or let go by a finger. A frame at a time, and with viewRef, which all the
  // layers over the preview are painted from: they go along with it, and what
  // takes over (the wheel, a drag) goes on from what is on the screen.
  function glideTo(to) {
    const image = imageRef.current;
    const from = viewRef.current;
    if (!image || !from) return;
    if (document.hidden || reducedMotion()) {
      applyView(to, { previewDuringMotion: true, immediate: true });
      return;
    }
    stopGlide();
    beginDetailInteraction();
    // Zoomed from its first frame on the way in, until its last on the way out.
    syncZoomedState(Math.max(from.scale, to.scale));
    // The clock and the curve, and what holds the preview where each frame puts
    // it. Left to run by itself it would be ahead of what is painted over it.
    const move = image.animate({ transform: Array(2).fill(transformOf(from)) }, GLIDE);
    move.pause();
    const glide = { from, to, image, move, last: performance.now(), frame: 0 };
    glideRef.current = glide;
    const step = (time) => {
      // A late frame moves it on by no more than a couple of good ones.
      move.currentTime += clamp(time - glide.last, 1, 25);
      glide.last = time;
      const { progress } = move.effect.getComputedTiming();
      viewRef.current = viewBetween(glide.from, glide.to, progress);
      if (progress === 1) {
        applyView(glide.to, { previewDuringMotion: true, immediate: true });
        // The original is put over the preview now that it is there.
        settleDetailInteraction(20);
        return;
      }
      move.effect.setKeyframes({ transform: Array(2).fill(transformOf(viewRef.current)) });
      paintView();
      glide.frame = requestAnimationFrame(step);
    };
    glide.frame = requestAnimationFrame(step);
  }

  // Leaves the photo where the glide has it.
  function stopGlide() {
    const glide = glideRef.current;
    if (!glide) return;
    glideRef.current = null;
    cancelAnimationFrame(glide.frame);
    glide.image.style.transform = transformOf(viewRef.current);
    glide.move.cancel();
  }

  // A finger down on a gliding photo holds it.
  function catchGlide() {
    if (glideRef.current) applyView(viewRef.current, { previewDuringMotion: true, immediate: true });
  }

  const touchHandlers = useTouchGestures({
    enabled: touch && open && isPicture,
    viewportRef,
    viewRef,
    getSize: () => logicalSizeRef.current,
    getFit: () => (logicalSizeRef.current ? computeFit(logicalSizeRef.current.width, logicalSizeRef.current.height) : null),
    move: (view) => applyView(view, { previewDuringMotion: true }),
    glideTo,
    catchGlide,
    maxScale: MAX_SCALE,
    canGoPrev,
    canGoNext,
    onStep: (step) => onIndexChange?.(clampedIndex + step),
    onClose,
    onTap: () => {
      if (showSheet) onToggleInfo?.();
      else setControlsRevealed((shown) => !shown);
    },
  });

  if (!open || !currentItem) return null;

  function handleImageLoad(event) {
    const width = event.currentTarget.naturalWidth;
    const height = event.currentTarget.naturalHeight;
    if (!width || !height) return;
    const logicalSize = resolveLightboxLogicalSize(width, height, metaWidth, metaHeight);
    const { width: logicalWidth, height: logicalHeight } = logicalSize;
    logicalSizeRef.current = logicalSize;
    event.currentTarget.style.width = `${logicalWidth}px`;
    event.currentTarget.style.height = `${logicalHeight}px`;
    setNaturalSize(logicalSize);
    applyInitialFit(logicalWidth, logicalHeight);
    photos.loaded();
    motion.fitted();
    if (detailImageRef.current) {
      detailImageRef.current.style.width = `${logicalWidth}px`;
      detailImageRef.current.style.height = `${logicalHeight}px`;
      if (detailReadyRef.current && !detailSettleTimerRef.current) {
        revealDetail();
      }
    }
    setLoadState("ready");
    // Cached images fire onLoad synchronously during render before refs commit,
    // so the first computeFit may see a null viewport and fall back to scale=1
    // (the image then displays at natural size — huge for ultra-wide stickers).
    // Re-fit on the next frame once layout has settled.
    requestAnimationFrame(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      applyInitialFit(logicalWidth, logicalHeight);
    });
  }

  function applyInitialFit(width, height) {
    const fit = computeFit(width, height);
    const previous = viewRef.current;
    // A reload of the same item (preview repair, source fallback) must not
    // yank an already-zoomed view back to Fit — keep the user's view and only
    // refresh the fit reference.
    const wasAtFit = !previous || previous.scale <= fitScaleRef.current + 0.001;
    fitScaleRef.current = fit.scale;
    const next = wasAtFit ? fit : previous;
    viewRef.current = next;
    syncZoomedState(next.scale);
    paintScaleControls(next.scale);
    if (imageRef.current) {
      imageRef.current.style.transform = transformOf(next);
      imageRef.current.style.visibility = "visible";
    }
    gpuLayerRef.current?.paint();
    proofLayersRef.current?.paint();
  }

  function handleImageError() {
    if (sourceIndex < sources.length - 1) {
      setSourceIndex((current) => current + 1);
      return;
    }
    failedItemRef.current = currentItem.asset_id || null;
    setLoadState("error");
  }

  function handlePointerDown(event) {
    if (event.button !== 0) return;
    const at = { x: event.clientX, y: event.clientY };
    const fits = comesToFit();
    pressRef.current = fits ? at : null;
    if (canTurn()) photos.strip.down(event);
    // Nor is there anything to drag on one that is on its way back.
    if (fits) return;
    event.preventDefault();
    setDragging(true);
    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = at;
  }

  function handlePointerMove(event) {
    const press = pressRef.current;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_SLOP) pressRef.current = null;
    if (photos.strip.move(event)) return;
    if (!dragging || activePointerIdRef.current !== event.pointerId) return;
    // A photo that fits stays where it is, and one on its way there gets there.
    if (comesToFit()) return;
    const glide = glideRef.current;
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    const moved = (view) => ({ ...view, tx: view.tx + dx, ty: view.ty + dy });
    // Still zooming in: it goes on, and along with the pointer.
    if (glide) Object.assign(glide, { from: moved(glide.from), to: moved(glide.to) });
    else applyView(moved(viewRef.current));
  }

  function handlePointerUp(event) {
    photos.strip.up(event);
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  // Zooms in on the spot under the pointer.
  function zoomInAt(event) {
    const current = viewRef.current;
    const rect = motion.stack.current?.getBoundingClientRect();
    if (!current || !rect) return;
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const nextScale = clamp(Math.max(1, fitScaleRef.current * 2), fitScaleRef.current, MAX_SCALE);
    const ratio = nextScale / current.scale;
    glideTo({
      scale: nextScale,
      tx: mx - ratio * (mx - current.tx),
      ty: my - ratio * (my - current.ty),
    });
  }

  // A photo that fits is zoomed by the first click, at once: whether a second
  // one follows is not waited for, and the second one leaves it zoomed.
  function handleClick(event) {
    event.stopPropagation();
    if (event.detail > 1) return;
    clickZoomedRef.current = canClickZoom && Boolean(pressRef.current) && comesToFit() && event.target === imageRef.current;
    if (clickZoomedRef.current) zoomInAt(event);
  }

  function handleDoubleClick(event) {
    if (clickZoomedRef.current || !viewRef.current) return;
    if (comesToFit()) zoomInAt(event);
    else resetToFit(glideTo);
  }

  function handleSliderChange(event) {
    zoomFromCenter(Math.exp(Number(event.target.value)));
  }

  async function handleDetailLoad(event) {
    const image = event.currentTarget;
    const assetId = currentItem.asset_id;
    const loadedUrl = detailUrl;
    try {
      await image.decode();
    } catch {
      // Chromium rejects decode() for very large bitmaps (EncodingError seen
      // with ~100MP JPEGs) even though the image renders fine through the
      // normal raster path. onLoad already proved the data is good — reveal
      // anyway and accept the one-time raster cost.
    }
    if (
      activeAssetIdRef.current !== assetId
      || detailUrlRef.current !== loadedUrl
      || detailImageRef.current !== image
    ) return;
    detailReadyRef.current = true;
    rawZoomRef.current?.paint();
    const logicalSize = logicalSizeRef.current;
    if (logicalSize) {
      image.style.width = `${logicalSize.width}px`;
      image.style.height = `${logicalSize.height}px`;
    }
    // A pending settle timer means the user is interacting; its callback
    // reveals once the view stops moving.
    if (!detailSettleTimerRef.current) revealDetail();
  }

  function handleDetailError(event) {
    detailReadyRef.current = false;
    detailVisibleRef.current = false;
    event.currentTarget.style.visibility = "hidden";
  }

  return (
    <LayerScope layer={lightboxLayer}>
    <div
      style={{ zIndex: Z.lightbox, "--lightbox-info": showInfo && !showSheet ? "var(--inspector-width)" : "0px", "--lightbox-paper": proof.white }}
      ref={motion.root}
      data-layer="lightbox"
      data-lightbox-touch={touch || undefined}
      data-lightbox-sheet={showSheet || undefined}
      data-lightbox-floating={floatingControls || undefined}
      data-lightbox-inset={proofMode || !isPicture || undefined}
      data-lightbox-controls-hidden={(floatingControls && !controlsRevealed) || undefined}
      className={[
        "fixed inset-0 flex flex-col",
        proofMode ? "bg-white" : "bg-black/90 backdrop-blur-sm",
      ].join(" ")}
      data-lightbox-proof={proofMode ? "true" : "false"}
      onClick={motion.close}
      onPointerEnter={floatingControls && !touch ? handleControlsPointerMove : undefined}
      onPointerMove={floatingControls && !touch ? handleControlsPointerMove : undefined}
      onPointerLeave={floatingControls && !touch ? hideControls : undefined}
    >
      {touch ? (
        <OverlayButton
          className="lightbox-back"
          aria-label={t("lightbox.back")}
          data-testid="lightbox-back"
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          <ChevronLeft className="h-5 w-5 stroke-[1.5]" />
        </OverlayButton>
      ) : null}
      <div
        data-lightbox-control
        className={[
          "lightbox-header pointer-events-none flex shrink-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 px-6 py-5",
          proofMode ? "invisible" : "",
        ].join(" ")}
        onClick={floatingControls ? (event) => event.stopPropagation() : undefined}
      >
        <div className="lightbox-caption pointer-events-auto min-w-0 max-w-max flex-1">
          <div className="truncate text-[15px] font-medium text-white" data-lightbox-title>{title}</div>
          <div className="mt-1 truncate text-[12px] text-white/60" data-lightbox-position>
            {items.length > 0 ? `${clampedIndex + 1} / ${items.length}` : ""}
            {(shownSize.width > 0 && shownSize.height > 0) ? ` · ${shownSize.width} × ${shownSize.height}` : ""}
          </div>
          {/* What culling keys set (P / X / U, 0-5): there is no grid badge to
              see in here. */}
          {currentItem && (currentItem.app_flag === 1 || currentItem.app_flag === -1 || currentItem.app_rating > 0) ? (
            <div className="lightbox-marks mt-1.5 flex flex-wrap items-center gap-2 whitespace-nowrap text-[11.5px]" data-testid="lightbox-marks">
              {currentItem.app_flag === 1 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-black/80" data-lightbox-flag="pick">
                  <Flag className="h-3 w-3 fill-current" />{t("flag.pick")}
                </span>
              ) : currentItem.app_flag === -1 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[#ff8a80]" data-lightbox-flag="reject">
                  <FlagOff className="h-3 w-3" />{t("flag.reject")}
                </span>
              ) : null}
              {currentItem.app_rating > 0 ? (
                <span className="inline-flex items-center gap-0.5 text-[rgb(225,180,105)]" aria-label={t("lightbox.stars", { count: currentItem.app_rating })}>
                  {Array.from({ length: currentItem.app_rating }, (_, i) => <Star key={i} className="h-3 w-3 fill-current" />)}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-2" onClick={(event) => event.stopPropagation()}>
          <div className="lightbox-tools flex items-center rounded-full border border-white/15 bg-black/40 p-0.5 text-white">
            {isPicture && onStartSlideshow && (
              <Slideshow show={slideshow} onStart={onStartSlideshow} onClose={motion.close} />
            )}
            {onEdit && isPicture && !onPassOn && (
              <HeaderAction
                icon={Pencil}
                label={opensOriginal ? tInspector("editedFrom.original") : t("lightbox.edit")}
                shortcut={touch ? null : shortcutLabel("photo.edit")}
                isBusy={slow === "edit"}
                onClick={() => void press("edit", () => onEdit(onDemandHd ? { ...currentItem, preview_hd_path: onDemandHd } : currentItem))}
              />
            )}
            {onToggleProof && isPicture && !touch && (
              <HeaderAction
                icon={ProofIcon}
                label={t("lightbox.proof")}
                shortcut={shortcutLabel("lightbox.proof")}
                aria-pressed={proofMode}
                onClick={onToggleProof}
              />
            )}
            {isPicture && (
              <HeaderAction
                icon={Contrast}
                label={t("lightbox.monochrome")}
                tip={t(monochrome ? "lightbox.showColor" : "lightbox.monochrome")}
                aria-pressed={monochrome}
                onClick={() => setMonochrome((active) => !active)}
              />
            )}
            {info && onToggleInfo && (
              <HeaderAction
                icon={Info}
                label={t("lightbox.info")}
                shortcut={touch ? null : shortcutLabel("lightbox.info")}
                aria-pressed={showInfo}
                data-testid="lightbox-info-toggle"
                onClick={onToggleInfo}
              />
            )}
            {isPicture && !touch && (
              <HeaderAction
                icon={Pin}
                label={t("lightbox.pinControls")}
                tip={t(controlsPinned ? "lightbox.unpinControls" : "lightbox.pinControls")}
                aria-pressed={controlsPinned}
                onClick={() => {
                  if (controlsPinned) setControlsRevealed(true);
                  setControlsPinned(!controlsPinned);
                }}
              />
            )}
          </div>
          {touch ? null : (
            <OverlayButton data-lightbox-dismiss aria-label={t("lightbox.back")} onClick={motion.close}>
              <X className="h-4 w-4" />
            </OverlayButton>
          )}
        </div>
      </div>

      {!proofMode && !touch && canGoPrev ? (
        <OverlayButton
          data-lightbox-control
          aria-label={t("lightbox.previous")}
          onClick={(event) => {
            event.stopPropagation();
            onIndexChange(clampedIndex - 1);
          }}
          className="pointer-events-auto absolute left-6 top-1/2 z-10 -translate-y-1/2"
        >
          <ChevronLeft className="h-5 w-5 stroke-[1.5]" />
        </OverlayButton>
      ) : null}

      {!proofMode && !touch && canGoNext ? (
        <OverlayButton
          data-lightbox-control
          aria-label={t("lightbox.next")}
          onClick={(event) => {
            event.stopPropagation();
            onIndexChange(clampedIndex + 1);
          }}
          className="pointer-events-auto absolute top-1/2 z-10 -translate-y-1/2"
          style={{ right: "calc(var(--lightbox-info, 0px) + 1.5rem)" }}
        >
          <ChevronRight className="h-5 w-5 stroke-[1.5]" />
        </OverlayButton>
      ) : null}

      <div
        ref={viewportRef}
        data-lightbox-viewport="true"
        onClick={handleClick}
        onDoubleClick={touch || isAudio ? undefined : handleDoubleClick}
        onPointerDown={touch ? touchHandlers.onPointerDown : handlePointerDown}
        onPointerMove={touch ? touchHandlers.onPointerMove : handlePointerMove}
        onPointerUp={touch ? touchHandlers.onPointerUp : handlePointerUp}
        onPointerCancel={touch ? touchHandlers.onPointerCancel : handlePointerUp}
        className={[
          "relative min-h-0 flex-1 overflow-hidden",
          isZoomed ? (dragging ? "cursor-grabbing" : "cursor-grab") : "",
        ].join(" ")}
        style={{ touchAction: "none" }}
      >
        {!isAudio && loadState === "error" ? (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-white/70">
            {t("lightbox.failedToLoad")}
          </div>
        ) : null}

        {isAudio ? (
          <LightboxTrack item={currentItem} title={title} onAudition={onAudition} />
        ) : isVideo && videoSrc ? (
          <>
            <VideoPlayer
              key={httpMediaUrl(proxySrc || videoSrc)}
              src={httpMediaUrl(proxySrc || videoSrc)}
              nativePath={proxySrc ? null : videoSrc}
              onError={requestVideoProxy}
            />
            {proxyPending ? (
              <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/50 text-[13px] text-white/85">
                {t("lightbox.preparingVideo")}
              </div>
            ) : null}
          </>
        ) : (
          <>
          <PhotoStrip box={photos.box} slots={slides ? photos.slots : []} filter={monochrome ? "grayscale(1)" : undefined} />
          <div
            ref={motion.stack}
            data-lightbox-photo={isZoomed ? "zoomed" : ""}
            className="absolute inset-0 origin-top-left"
            style={{ filter: isPicture && monochrome && !isOnPaper ? "grayscale(1)" : undefined }}
          >
            {imagePath ? (
              <img
                key={`${currentItem.asset_id}:${imageUrl}`}
                data-lightbox-layer="preview"
                src={imageUrl}
                alt={currentItem.stem || ""}
                onLoad={handleImageLoad}
                onError={handleImageError}
                draggable={false}
                decoding="async"
                className={`absolute left-0 top-0 max-w-none select-none ${canClickZoom && !isZoomed ? "cursor-zoom-in" : ""}`}
                style={{
                  transformOrigin: "0 0",
                  transform: "translate3d(0, 0, 0) scale(1)",
                  visibility: "hidden",
                  opacity: isOnPaper && onPaperUrl === imageUrl ? 0 : undefined,
                  willChange: "transform",
                }}
                ref={imageRef}
              />
            ) : null}

            {isPicture && look && imageUrl ? (
              <ProofLayers
                key={currentItem.asset_id}
                ref={proofLayersRef}
                url={imageUrl}
                detailUrl={canUseDetail ? detailUrl : null}
                look={look}
                viewportRef={viewportRef}
                getView={() => viewRef.current}
                getSize={() => logicalSizeRef.current}
                onShown={setOnPaperUrl}
              />
            ) : null}

            {isPicture && gpuDetail ? (
              <LargeImageLayer
                ref={gpuLayerRef}
                layerKey={detailUrl}
                path={detailPath}
                look={look}
                viewportRef={viewportRef}
                getView={() => viewRef.current}
                getSize={() => logicalSizeRef.current}
                onFail={setGpuFailedUrl}
              />
            ) : null}

            {isPicture && canUseDetail && !isOnPaper ? (
              <img
                key={detailUrl}
                data-lightbox-layer="detail"
                src={detailUrl}
                alt=""
                aria-hidden="true"
                onLoad={handleDetailLoad}
                onError={handleDetailError}
                draggable={false}
                decoding="async"
                className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
                style={{
                  width: naturalSize ? `${naturalSize.width}px` : undefined,
                  height: naturalSize ? `${naturalSize.height}px` : undefined,
                  transformOrigin: "0 0",
                  transform: "translate3d(0, 0, 0) scale(1)",
                  visibility: "hidden",
                  willChange: "transform",
                }}
                ref={detailImageRef}
              />
            ) : null}
            {isZoomed && !isOnPaper && rawHd && naturalSize && loadState === "ready" && api.has("rawEditSource") ? (
              <RawZoomLayer
                key={JSON.stringify([catalogKey, currentItem.asset_id, currentItem.image_path, imageRevision, rawHd])}
                ref={rawZoomRef}
                item={currentItem}
                hdPath={rawHd}
                hdRef={hasDetail ? detailImageRef : imageRef}
                viewRef={viewRef}
                viewportRef={viewportRef}
                size={naturalSize}
                controls={zoomControls}
              />
            ) : null}
          </div>
          </>
        )}

        {isPicture && loadState === "loading" && showLoadingText ? (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-white/70">
            {t("lightbox.loadingLarge")}
          </div>
        ) : null}
      </div>

      {isPicture && onPassOn ? (
        <div
          data-lightbox-control="bottom"
          className="pointer-events-none flex shrink-0 items-center justify-center gap-3 py-3"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="pointer-events-auto inline-flex h-9 items-center gap-2 rounded-full border border-white/12 bg-black/26 px-3 text-[12px] font-medium text-white/80 transition-colors hover:border-white/18 hover:bg-black/36 hover:text-white"
            data-testid="lightbox-pass-on"
            onClick={onPassOn}
          >
            <Monitor className="h-4 w-4" />
            {t("lightbox.editOnComputer")}
          </button>
        </div>
      ) : null}
      {isPicture && !onPassOn && (
        <div
          ref={rawHd ? setZoomControls : null}
          data-lightbox-control="bottom"
          className={[
            "pointer-events-none flex shrink-0 items-center justify-center gap-3 py-4",
            proofMode ? "invisible" : "",
          ].join(" ")}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:bg-white/10 hover:text-white"
            onClick={() => {
              zoomFromCenter((viewRef.current?.scale || 1) / WHEEL_ZOOM_STEP);
            }}
          >
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={Math.log(MIN_SCALE)}
            max={Math.log(MAX_SCALE)}
            step={0.01}
            defaultValue={Math.log(1)}
            onChange={handleSliderChange}
            ref={sliderRef}
            className="lightbox-slider pointer-events-auto w-32 min-w-12"
            aria-label={t("lightbox.zoomLevel")}
          />
          <button
            type="button"
            className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:bg-white/10 hover:text-white"
            onClick={() => {
              zoomFromCenter((viewRef.current?.scale || 1) * WHEEL_ZOOM_STEP);
            }}
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            ref={scaleLabelRef}
            className="pointer-events-auto ml-1 w-12 shrink-0 rounded px-1 py-0.5 text-center text-[11px] tabular-nums text-white/50 transition-colors hover:bg-white/10 hover:text-white/80"
            onClick={() => resetToFit()}
            title={t("lightbox.resetToFit")}
          >
            {formatPercent(viewRef.current?.scale || 1)}
          </button>
        </div>
      )}
      <Filmstrip items={items || []} index={clampedIndex} onPick={(i) => onIndexChange?.(i)} hidden={!!proofMode} motion={photos.strip} />

      {proofMode && isPicture && !touch && onToggleProof ? <ProofBar proof={proof} onExit={onToggleProof} /> : null}

      {/* Dark whatever the app's theme: the lightbox always is. The same
          rounded pane, the same width and the same 8px off the window's edge
          as the grid's inspector, so the details stay where they were. */}
      {showInfo ? (
        <div
          data-testid="lightbox-info"
          onFocusCapture={() => slideshow?.pause()}
          className="lightbox-info-pane theme-dark absolute bottom-2 right-2 top-2 z-30 overflow-hidden rounded-[18px] text-text"
          data-sheet={showSheet || undefined}
          style={showSheet ? undefined : { width: "calc(var(--inspector-width) - 8px)" }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {showSheet ? <SheetGrip label={t("lightbox.closeInfo")} onClose={onToggleInfo} /> : null}
          {info}
        </div>
      ) : null}
    </div>
    </LayerScope>
  );
}
