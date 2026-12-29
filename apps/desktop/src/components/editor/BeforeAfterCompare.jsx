import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, Rows2, X } from "lucide-react";
import { Modal, cx } from "../../ui";
import { localFileUrl } from "../../utils/format";
import { usePref } from "../../hooks/usePref";
import { oneOf } from "../../utils/prefs";
import { wheelZoomFactor } from "../../utils/wheelZoom";

// Side by side or top/bottom: one choice for every compare (the gallery's and
// the editor's), remembered (utils/prefs.js). A caller that holds no layout
// of its own gets the remembered one.
const LAYOUT_PREF = "compare.layout";
const checkLayout = oneOf(["side", "stack"]);

function ToolbarBtn({ active, icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      className={cx(
        "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
        active ? "bg-white/12 text-white" : "text-white/40 hover:bg-white/8 hover:text-white/70",
      )}
      onClick={onClick}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

/**
 * Each cell renders its image with object-contain (browser handles aspect ratio),
 * then applies CSS transform for zoom & pan — no manual dimension math.
 * `preview`: a small picture of the same photo, under it from the start, as in the
 * lightbox: an original of 85 MP takes most of a second to decode. Until all of it
 * is read it stays hidden, or its first rows would show alone.
 */
function CompareCell({ src, preview, label, zoom, pan, originPct, onWheel, onPointerDown, onPointerMove, onPointerUp }) {
  const [loaded, setLoaded] = useState(null);
  const under = preview && preview !== src ? preview : null;
  const picture = {
    draggable: false,
    decoding: "async",
    className: "absolute inset-0 h-full w-full object-contain",
    style: {
      transformOrigin: `${originPct.x}% ${originPct.y}%`,
      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
      willChange: "transform",
    },
  };
  return (
    <div
      className="relative flex-1 overflow-hidden"
      style={{ cursor: "grab", touchAction: "none" }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {under && <img {...picture} src={under} alt="" aria-hidden="true" data-testid="compare-preview" />}
      <img
        {...picture}
        src={src}
        alt={label}
        data-testid="compare-image"
        onLoad={() => setLoaded(src)}
        style={{ ...picture.style, visibility: under && loaded !== src ? "hidden" : undefined }}
      />
      <div className="absolute left-3 top-3 rounded bg-black/50 px-2 py-0.5 text-[10px] font-medium text-white/60 backdrop-blur-sm">
        {label}
      </div>
    </div>
  );
}

// `labels`: what each side is called, the first one's first.
// `previews`: a small picture of each side, or null, to show until the side's own is there.
// `resetKey`: what counts as "other photos" for the zoom and pan; by default
// the two paths, but the gallery passes asset ids, because a RAW's path
// changes once its HD preview arrives and that must not reset the view.
export default function BeforeAfterCompare({ beforePath, afterPath, previews = [], layout: layoutProp, labels, resetKey, onClose, onLayoutChange }) {
  const [rememberedLayout, rememberLayout] = usePref(LAYOUT_PREF, "side", checkLayout);
  const layout = checkLayout(layoutProp) || rememberedLayout;
  const chooseLayout = (next) => {
    rememberLayout(next);
    onLayoutChange?.(next);
  };
  const { t } = useTranslation("editor");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [originPct, setOriginPct] = useState({ x: 50, y: 50 });
  const panStart = useRef(null);

  const horizontal = layout === "side";
  const beforeSrc = localFileUrl(beforePath);
  const afterSrc = localFileUrl(afterPath);

  // Reset on other photos / layout change
  const viewKey = resetKey ?? `${beforePath}|${afterPath}`;
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setOriginPct({ x: 50, y: 50 });
  }, [viewKey, layout]);

  // Zoom centered on mouse position within the cell
  const onWheel = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    setOriginPct({ x: px, y: py });
    const factor = wheelZoomFactor(e, rect.height);
    setZoom((z) => Math.max(0.2, Math.min(20, z * factor)));
  }, []);

  // Synced pan
  const onPointerDown = useCallback((e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    panStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  }, [pan]);

  const onPointerMove = useCallback((e) => {
    if (!panStart.current) return;
    setPan({
      x: panStart.current.px + (e.clientX - panStart.current.x),
      y: panStart.current.py + (e.clientY - panStart.current.y),
    });
  }, []);

  const onPointerUp = useCallback((e) => {
    panStart.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  const cellProps = { zoom, pan, originPct, onWheel, onPointerDown, onPointerMove, onPointerUp };

  // A full-screen surface, not a card. A modal layer (ui/layers.js): Escape
  // closes the compare and not the editor or the lightbox below.
  return (
    <Modal z="overlay" backdrop="none" card={false} onClose={onClose}>
      <div className="absolute inset-0 flex flex-col bg-[rgb(8,8,8)]">
        {/* Header */}
        <div
          className="grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center bg-[rgb(14,14,14)] px-4"
          data-testid="compare-header"
        >
          <div aria-hidden="true" />
          <div className="flex items-center gap-1" data-testid="compare-layout-controls">
            <ToolbarBtn active={layout === "side"} icon={Columns2} label={t("compare.sideBySide")} onClick={() => chooseLayout("side")} />
            <ToolbarBtn active={layout === "stack"} icon={Rows2} label={t("compare.topBottom")} onClick={() => chooseLayout("stack")} />
          </div>
          <button
            type="button"
            className="flex h-7 w-7 items-center justify-center justify-self-end rounded-md text-white/40 transition-colors hover:bg-white/8 hover:text-white/70"
            data-testid="compare-close"
            onClick={onClose}
            title={t("compare.close")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Compare area */}
        <div className={`min-h-0 flex-1 flex ${horizontal ? "flex-row" : "flex-col"}`}>
          <CompareCell src={beforeSrc} preview={localFileUrl(previews[0])} label={labels[0]} {...cellProps} />
          <div className={`${horizontal ? "w-[2px]" : "h-[2px]"} shrink-0 bg-white/8`} />
          <CompareCell src={afterSrc} preview={localFileUrl(previews[1])} label={labels[1]} {...cellProps} />
        </div>

        {/* Footer */}
        <div className="flex h-8 shrink-0 items-center justify-center bg-[rgb(14,14,14)] text-[10px] text-white/30">
          {t("compare.hint")}
        </div>
      </div>
    </Modal>
  );
}
