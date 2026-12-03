import api from "../../../src/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Sparkles, Trash2, Star, Loader2, RotateCcw } from "lucide-react";

import { SliderRow, TextInput } from "../../../src/ui";
import { localFileUrl, fileName, stickerLabel } from "../../../src/utils/format";
import ColorPickerPopover from "../../../src/components/collage/ColorPickerPopover";
import { usePref } from "../../../src/hooks/usePref";
import { fields, hexColor, intIn } from "../../../src/utils/prefs";

// The Sticker tool's panel (the sticker feature module) — only handles
// "production" of sticker PNGs:
//   • Library tab: browse / star / delete entries from local sticker folder
//   • Create new tab: run VisionKit subject segmentation on the current image,
//     pick an instance, adjust outline, bake to PNG, save to library
//
// This component intentionally does NOT add layers to the editor canvas —
// consumption happens in the Text tool's layer system.
//
// What is segmented is a picture of what is on screen: `renderInput` (the
// tool's hook, useStickerTool) draws the selection, or without one the photo as
// cropped, and `ready` says the photo is there to draw.

export default function StickerPanel({ sourcePath, sourceLabel, pushToast, region, onClearRegion, renderInput, cropped, ready }) {
  const { t } = useTranslation("sticker");
  const [stickers, setStickers] = useState([]);
  const [highlightId, setHighlightId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const list = await api.stickerList();
      setStickers(list || []);
    } catch (err) {
      console.error("[StickerPanel] list failed", err);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  function handleSaved(entry) {
    setStickers((prev) => [entry, ...prev.filter((s) => s.id !== entry.id)]);
    setHighlightId(entry.id);
    pushToast?.({
      title: t("savedTitle"),
      message: entry.sourceLabel || t("savedMsg"),
      ttl: 6000,
    });
    setTimeout(() => setHighlightId((id) => (id === entry.id ? null : id)), 2000);
  }

  // One scrolling column: make-a-sticker on top, the library underneath.
  // (Was two tabs; the tab switch hid the library while detecting and hid
  // the detect button while browsing.)
  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto pt-3">
        <CreateNew
          sourcePath={sourcePath}
          sourceLabel={sourceLabel}
          onSaved={handleSaved}
          pushToast={pushToast}
          region={region}
          onClearRegion={onClearRegion}
          renderInput={renderInput}
          cropped={cropped}
          ready={ready}
        />
        <Library
          stickers={stickers}
          highlightId={highlightId}
          onChanged={refresh}
        />
      </div>
    </div>
  );
}

/* ─── Library tab ─────────────────────────────────────────────── */

function Library({ stickers, highlightId, onChanged }) {
  const { t } = useTranslation("sticker");
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    if (!query.trim()) return stickers;
    const q = query.trim().toLowerCase();
    return stickers.filter((s) => stickerLabel(s).toLowerCase().includes(q));
  }, [stickers, query]);

  async function handleDelete(sticker) {
    if (!confirm(t("deleteConfirm", { label: stickerLabel(sticker) }))) return;
    await api.stickerDelete(sticker.id);
    onChanged();
  }
  async function handleStar(sticker) {
    await api.stickerToggleStar(sticker.id);
    onChanged();
  }

  return (
    <div className="px-3 pb-3">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-[9px] uppercase tracking-wider text-muted3">{t("library")}</h4>
        <span className="text-[10px] text-muted3">{t("inLibrary", { count: stickers.length })}</span>
      </div>
      <div className="pb-2">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted3" />
          <TextInput
            size="md"
            value={query}
            onChange={setQuery}
            placeholder={t("search")}
            className="w-full pl-7"
          />
        </div>
      </div>

      <div className="pt-1">
        {stickers.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {filtered.map((s) => (
              <StickerThumb
                key={s.id}
                sticker={s}
                highlight={highlightId === s.id}
                onDelete={() => handleDelete(s)}
                onStar={() => handleStar(s)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState() {
  const { t } = useTranslation("sticker");
  return (
    <div className="mt-2 flex flex-col items-center gap-1.5 rounded-lg bg-[var(--fill)] px-4 py-6 text-center">
      <div className="text-[12px] text-text">{t("noStickers")}</div>
      <div className="text-[11px] leading-relaxed text-muted2">{t("emptyHint")}</div>
    </div>
  );
}

function StickerThumb({ sticker, highlight, onDelete, onStar }) {
  const { t } = useTranslation("sticker");
  return (
    <div className="group flex flex-col" title={stickerLabel(sticker)}>
      <div
        className={[
          "relative aspect-square overflow-hidden rounded-app border bg-checker transition-all",
          highlight
            ? "border-[rgb(var(--accent-color))] ring-2 ring-[rgb(var(--accent-color))]"
            : "border-border hover:border-[rgb(var(--accent-color))]",
        ].join(" ")}
      >
        <img
          src={localFileUrl(sticker.thumbPath || sticker.path)}
          alt=""
          className="h-full w-full object-contain"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData("application/x-afterframe-sticker", JSON.stringify({
              id: sticker.id, path: sticker.path,
            }));
          }}
        />
        {sticker.starred && (
          <Star className="absolute left-1 top-1 h-3 w-3 fill-[rgb(var(--accent-color))] text-[rgb(var(--accent-color))]" />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-6 items-end justify-end gap-1 bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onStar(); }}
            className="flex h-4 w-4 items-center justify-center rounded text-white/80 hover:text-white"
            title={sticker.starred ? t("unstar") : t("star")}
          >
            <Star className={`h-3 w-3 ${sticker.starred ? "fill-current" : ""}`} />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDelete(); }}
            className="flex h-4 w-4 items-center justify-center rounded text-white/80 hover:text-white"
            title={t("delete")}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
      <div className="mt-1 truncate px-0.5 text-[9px] text-muted2">
        {stickerLabel(sticker)}
      </div>
    </div>
  );
}

/* ─── Create new tab ─────────────────────────────────────────── */

const DEFAULT_OUTLINE = { width: 8, color: "#ffffff" };
const checkOutline = (value) => {
  const outline = fields({ width: intIn(0, 32), color: hexColor })(value);
  return outline ? { ...DEFAULT_OUTLINE, ...outline } : undefined;
};

function CreateNew({ sourcePath, sourceLabel, onSaved, pushToast, region, onClearRegion, renderInput, cropped, ready }) {
  const { t } = useTranslation("sticker");
  const [phase, setPhase] = useState("idle"); // idle | detecting | preview | saving
  const [, setScratchDir] = useState(null);
  const [instances, setInstances] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);
  // The outline is remembered for the next cut-out (utils/prefs.js).
  const [outline, setOutline] = usePref("sticker.outline", DEFAULT_OUTLINE, checkOutline);
  const [name, setName] = useState("");
  const [error, setError] = useState(null);
  const previousScratchRef = useRef(null);

  // When detection produces instances, prefill the name with the source stem
  // (no extension) — but only if the user hasn't typed one yet.
  useEffect(() => {
    if (instances.length === 0 || name) return;
    const base = (sourceLabel || fileName(sourcePath) || "").replace(/\.[^.]+$/, "");
    if (instances.length > 1) {
      setName(`${base} ${activeIdx + 1}`);
    } else {
      setName(base);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instances.length, activeIdx]);

  // Still on screen? Both steps of a detection take a while, and what comes
  // back after the panel went is nobody's.
  const aliveRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // Cleanup any pending scratch dir when unmounting or starting over.
  useEffect(() => {
    return () => {
      if (previousScratchRef.current) {
        api.stickerCleanupScratch(previousScratchRef.current);
        previousScratchRef.current = null;
      }
    };
  }, []);

  async function handleDetect() {
    if (!ready) return;
    setError(null);
    setPhase("detecting");
    try {
      // Clean up previous scratch dir if any.
      if (previousScratchRef.current) {
        await api.stickerCleanupScratch(previousScratchRef.current);
        previousScratchRef.current = null;
      }
      const input = await renderInput();
      if (!aliveRef.current) return;
      if (input.tooSmall) {
        setError(t("tooSmall"));
        setPhase("idle");
        return;
      }
      const result = await api.stickerDetect({ pngBytes: input.pngBytes });
      if (!aliveRef.current) {
        if (result.scratchDir) api.stickerCleanupScratch(result.scratchDir);
        return;
      }
      previousScratchRef.current = result.scratchDir;
      setScratchDir(result.scratchDir);
      setInstances(result.instances || []);
      setActiveIdx(0);
      if (!result.instances?.length) {
        setPhase("idle");
        pushToast?.({
          title: t("noSubjectTitle"),
          message: t("noSubjectMsg"),
          ttl: 6000,
        });
        return;
      }
      setPhase("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("idle");
    }
  }

  async function handleSave() {
    if (!instances.length) return;
    const inst = instances[activeIdx];
    if (!inst) return;
    setPhase("saving");
    setError(null);
    try {
      const bytes = await bakeOutline(inst.absolutePath, outline);
      const entry = await api.stickerSave({
        bytes,
        width: inst.width,
        height: inst.height,
        sourcePath,
        sourceLabel: sourceLabel || fileName(sourcePath) || null,
        name: name.trim() || null,
        instanceIndex: inst.index,
        outlineWidth: outline.width,
        outlineColor: outline.color,
      });
      // Reset state for next extraction
      if (previousScratchRef.current) {
        api.stickerCleanupScratch(previousScratchRef.current);
        previousScratchRef.current = null;
      }
      setScratchDir(null);
      setInstances([]);
      setName("");
      setPhase("idle");
      onSaved(entry);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("preview");
    }
  }

  function handleReset() {
    setError(null);
    setInstances([]);
    setActiveIdx(0);
    setPhase("idle");
    if (previousScratchRef.current) {
      api.stickerCleanupScratch(previousScratchRef.current);
      previousScratchRef.current = null;
    }
  }

  const activeInst = instances[activeIdx];

  return (
    <div>
      <div className="px-3 pb-3">
        <div className="mb-3">
          {phase === "idle" && (
            <button
              type="button"
              onClick={handleDetect}
              disabled={!ready}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border/60 bg-app text-[11px] text-text transition-colors hover:border-[rgb(var(--accent-color))] hover:bg-hover disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" /> {t("detectSubjects")}
            </button>
          )}
          {phase === "detecting" && (
            <div className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border/60 bg-app text-[11px] text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("detecting")}
            </div>
          )}

          {/* Plain caption, no box: the photo as cropped by default, or the marquee the user drew on the canvas. */}
          {region ? (
            <div className="mt-2 flex items-center gap-1.5 px-0.5 text-[10px] text-muted2">
              <span className="h-1.5 w-1.5 rounded-full bg-[rgb(var(--accent-color))]" />
              <span>{t("limitedToSelection")}</span>
              <span className="text-muted3">{Math.round(region.w * 100)}% × {Math.round(region.h * 100)}%</span>
              <button type="button" onClick={onClearRegion} className="ml-auto hover:text-text" title={t("clearSelection")}>
                {t("clear")}
              </button>
            </div>
          ) : (
            <div className="mt-2 px-0.5 text-[10px] leading-4 text-muted3">{t(cropped ? "detectsCrop" : "detectsFull")}</div>
          )}
        </div>

        {error && (
          <div className="mb-3 rounded-md bg-[rgb(var(--error-color)/0.08)] px-2 py-1.5 text-[10px] text-[rgb(var(--error-color))]">
            {error}
          </div>
        )}

        {phase !== "idle" && phase !== "detecting" && instances.length > 0 && (
          <>
            <Section label={t("detected", { count: instances.length })}>
              <div data-testid="detected-sticker-grid" className="grid grid-cols-4 gap-1.5">
                {instances.map((inst, i) => (
                  <button
                    key={inst.index}
                    type="button"
                    onClick={() => setActiveIdx(i)}
                    className={[
                      "relative aspect-square overflow-hidden rounded-app border-2 bg-checker transition-colors",
                      i === activeIdx ? "border-[rgb(var(--accent-color))]" : "border-border hover:border-border-strong",
                    ].join(" ")}
                  >
                    <img
                      src={localFileUrl(inst.absolutePath)}
                      alt=""
                      className="h-full w-full object-contain"
                    />
                  </button>
                ))}
              </div>
            </Section>

            <Section label={t("preview")}>
              <div className="mb-3 aspect-square overflow-hidden rounded-app border border-border bg-checker">
                {activeInst && (
                  <OutlinePreview
                    src={localFileUrl(activeInst.absolutePath)}
                    width={outline.width}
                    color={outline.color}
                  />
                )}
              </div>

              <SliderRow
                label={t("outline")}
                min={0}
                max={32}
                value={outline.width}
                onChange={(v) => setOutline((o) => ({ ...o, width: v }))}
                suffix="px"
              />
              <OutlineColorRow
                color={outline.color}
                onChange={(c) => setOutline((o) => ({ ...o, color: c }))}
              />
            </Section>

            <Section label={t("name")}>
              <TextInput
                size="md"
                value={name}
                onChange={setName}
                placeholder={t("stickerName")}
                className="w-full"
              />
            </Section>
          </>
        )}
      </div>

      {phase !== "idle" && phase !== "detecting" && instances.length > 0 && (
        <div className="flex items-center gap-1.5 border-t border-border/60 px-3 py-2">
          <button
            type="button"
            onClick={handleReset}
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted2 hover:bg-hover hover:text-text"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={phase === "saving"}
            className="ml-auto flex h-7 items-center gap-1.5 rounded-md bg-[rgb(var(--accent-color))] px-3 text-[11px] font-medium text-accentInk transition-all hover:brightness-110 disabled:opacity-60"
          >
            {phase === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {phase === "saving" ? t("saving") : t("saveSticker")}
          </button>
        </div>
      )}
    </div>
  );
}

const OUTLINE_PRESETS = ["#ffffff", "#000000", "#d2a05a", "#f55b5b", "#5bf59c", "#5b8cf5"];

function OutlineColorRow({ color, onChange }) {
  const { t } = useTranslation("sticker");
  const swatchRef = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3 mt-2 flex items-center gap-2">
      <span className="w-12 text-[10px] uppercase tracking-wider text-muted2">{t("color")}</span>
      <button
        ref={swatchRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="h-5 w-5 flex-shrink-0 rounded border border-border/60 transition-shadow hover:border-border-strong"
        style={{ backgroundColor: color }}
        title={t("pickColor")}
      />
      <span className="font-mono text-[10px] text-muted2">{color.toUpperCase()}</span>
      {open && (
        <ColorPickerPopover
          color={color}
          onChange={onChange}
          onClose={() => setOpen(false)}
          anchorEl={swatchRef.current}
          presets={OUTLINE_PRESETS}
        />
      )}
    </div>
  );
}

/* ─── Helper components ──────────────────────────────────────── */


function Section({ label, children }) {
  return (
    <div className="mb-3">
      <h4 className="mb-1.5 text-[9px] uppercase tracking-wider text-muted3">{label}</h4>
      {children}
    </div>
  );
}


/* ─── Outline preview (SVG) ──────────────────────────────────── */

function OutlinePreview({ src, width, color }) {
  // SVG feMorphology dilate on the source alpha → flood fill outline color →
  // composite under the original. Renders the same effect we'll bake.
  const filterId = useMemo(() => `outline-${Math.random().toString(36).slice(2)}`, []);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" className="h-full w-full">
      <defs>
        <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
          <feMorphology in="SourceAlpha" operator="dilate" radius={width / 4} result="dilated" />
          <feFlood floodColor={color} result="floodColor" />
          <feComposite in="floodColor" in2="dilated" operator="in" result="outline" />
          <feMerge>
            <feMergeNode in="outline" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <image
        href={src}
        x="0"
        y="0"
        width="100"
        height="100"
        preserveAspectRatio="xMidYMid meet"
        filter={`url(#${filterId})`}
      />
    </svg>
  );
}

/* ─── Bake outline → PNG bytes ───────────────────────────────── */

async function bakeOutline(srcPath, outline) {
  const img = await loadImage(localFileUrl(srcPath));
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  // Pad the canvas so the dilated outline doesn't get clipped at the edges.
  const pad = Math.ceil(outline.width) + 4;
  const W = w + pad * 2;
  const H = h + pad * 2;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";

  if (outline.width > 0) {
    // Stamp a colored copy of the alpha mask at offsets in a circle to
    // approximate dilate. drawImage with a flat color overlay is achieved
    // via globalCompositeOperation = "source-in" on a tinted mask canvas.
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = W;
    maskCanvas.height = H;
    const maskCtx = maskCanvas.getContext("2d");
    // Stamp the source image at (offset) positions on a circle so the union
    // of all alpha = dilated alpha. Use 12 stamps (every 30°) for smoothness.
    const r = outline.width;
    const stamps = 24;
    for (let i = 0; i < stamps; i++) {
      const ang = (i / stamps) * Math.PI * 2;
      maskCtx.drawImage(img, pad + Math.cos(ang) * r, pad + Math.sin(ang) * r);
    }
    // Tint mask to outline color
    maskCtx.globalCompositeOperation = "source-in";
    maskCtx.fillStyle = outline.color;
    maskCtx.fillRect(0, 0, W, H);

    ctx.drawImage(maskCanvas, 0, 0);
  }

  ctx.drawImage(img, pad, pad);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return await blob.arrayBuffer();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

