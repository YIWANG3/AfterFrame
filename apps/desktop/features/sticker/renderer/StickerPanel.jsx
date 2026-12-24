import api from "../../../src/api";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Sparkles, Trash2, Star, Loader2, RotateCcw } from "lucide-react";

import { SliderRow, TextInput } from "../../../src/ui";
import { localFileUrl, fileName, stickerLabel } from "../../../src/utils/format";
import ColorPickerPopover from "../../../src/components/collage/ColorPickerPopover";
import { lutEquals } from "../../../src/components/editor/state/editorStateModel";
import { bakeOutline, drawOutlinePreview, loadImage } from "./bakeOutline";
import { cutoutPixels } from "./cutoutLayer";
import { usePref } from "../../../src/hooks/usePref";
import { fields, hexColor, intIn } from "../../../src/utils/prefs";

// The Sticker tool's panel (the sticker feature module):
//   • Library tab: browse / star / delete entries from local sticker folder
//   • Create new tab: run VisionKit subject segmentation on the current image,
//     pick an instance, then either put it on the photo, over itself, as a layer
//     (cutoutLayer.js), or, in the section under that, adjust its outline, bake
//     it to a PNG and save that to the library
//
// The library's stickers become layers in the Text tool, not here.
//
// What is segmented is a picture of what is on screen: `renderInput` (the
// tool's hook, useStickerTool) draws the selection, or without one the photo as
// cropped, and `ready` says the photo is there to draw. `picture` is the hook's
// too: with another photo, or the same one turned, what was found is let go of.
//
// A subject that goes on the photo is as the photo is seen: `lut` is the edit's LUT
// now ({ id, strength }, or null), `grader` useLutTool's. `onPlace(cut, button)`
// puts it there: { dataUrl, natural, anchor, scale, name } (cutoutLayer.cutoutNode),
// and the button it was asked with.

export default function StickerPanel({
  sourcePath, sourceLabel, pushToast, region, onClearRegion, renderInput, cropped, ready, picture, lut, grader, onPlace,
}) {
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
          key={picture}
          sourcePath={sourcePath}
          sourceLabel={sourceLabel}
          onSaved={handleSaved}
          pushToast={pushToast}
          region={region}
          onClearRegion={onClearRegion}
          renderInput={renderInput}
          cropped={cropped}
          ready={ready}
          lut={lut}
          grader={grader}
          onPlace={onPlace}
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

function CreateNew({
  sourcePath, sourceLabel, onSaved, pushToast, region, onClearRegion, renderInput, cropped, ready, lut, grader, onPlace,
}) {
  const { t } = useTranslation("sticker");
  const [phase, setPhase] = useState("idle"); // idle | detecting | preview | placing | saving
  const busy = phase === "placing" || phase === "saving";
  const [instances, setInstances] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);
  // The outline is remembered for the next cut-out (utils/prefs.js).
  const [outline, setOutline] = usePref("sticker.outline", DEFAULT_OUTLINE, checkOutline);
  const [name, setName] = useState("");
  const [error, setError] = useState(null); // { of: "detect" | "place" | "save", text }, said by what failed
  const previousScratchRef = useRef(null);
  // What the instances were found in (renderInput's), for where they are on the photo.
  const lookedAtRef = useRef(null);
  const placeRef = useRef(null);
  // As it is by the time a subject's pixels are there.
  const nowRef = useRef(null);
  nowRef.current = { name, lut, grader, onPlace };

  // When detection produces instances, prefill the name with the source stem
  // (no extension), numbered where there are several — but only if the user
  // hasn't typed one yet.
  const prefilledRef = useRef("");
  useEffect(() => {
    if (instances.length === 0 || (name && name !== prefilledRef.current)) return;
    const base = (sourceLabel || fileName(sourcePath) || "").replace(/\.[^.]+$/, "");
    prefilledRef.current = instances.length > 1 ? `${base} ${activeIdx + 1}` : base;
    setName(prefilledRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instances.length, activeIdx]);

  // Still on screen? Both steps of a detection take a while, and what comes
  // back after the panel went is nobody's. As soon as it went: an effect that is
  // not a layout effect is undone a task later, and it can come back in between.
  const aliveRef = useRef(false);
  useLayoutEffect(() => {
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
        setError({ of: "detect", text: t("tooSmall") });
        setPhase("idle");
        return;
      }
      const result = await api.stickerDetect({ pngBytes: input.pngBytes });
      if (!aliveRef.current) {
        if (result.scratchDir) api.stickerCleanupScratch(result.scratchDir);
        return;
      }
      const { source, geometry, plan } = input;
      lookedAtRef.current = { source, geometry, plan };
      previousScratchRef.current = result.scratchDir;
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
      setError({ of: "detect", text: err instanceof Error ? err.message : String(err) });
      setPhase("idle");
    }
  }

  // The subject chosen as a layer on the photo, over itself. Its pixels are made first, which
  // takes a while; it is graded as the photo is by then, so once more where the photo's LUT
  // was undone meanwhile. It is called what it is, not as the file, but where the user named it.
  async function handlePlace() {
    const instance = instances[activeIdx];
    if (!instance || busy) return;
    setPhase("placing");
    setError(null);
    try {
      let cut;
      let gradedBy;
      do {
        gradedBy = nowRef.current.lut;
        cut = await cutoutPixels({ ...lookedAtRef.current, instance, grade: nowRef.current.grader(gradedBy) });
        if (!aliveRef.current) return;
      } while (!lutEquals(gradedBy, nowRef.current.lut));
      const given = nowRef.current.name === prefilledRef.current ? "" : nowRef.current.name.trim();
      nowRef.current.onPlace({ ...cut, name: given || t("cutoutName") }, placeRef.current);
    } catch (err) {
      if (!aliveRef.current) return; // its PNG went with the panel
      console.error("[StickerPanel] placing failed", err);
      setError({ of: "place", text: t("placeFailed") });
    }
    setPhase("preview");
  }

  async function handleSave() {
    const inst = instances[activeIdx];
    if (!inst) return;
    setPhase("saving");
    setError(null);
    // The folder of its PNG is the save's until it is over: the panel can go meanwhile (the
    // tool left, a turn undone), and the sticker is saved all the same.
    const scratchDir = previousScratchRef.current;
    previousScratchRef.current = null;
    try {
      // As large as the file, outline and all (the main process reads it off the file).
      const { bytes, width, height } = await bakeOutline(inst.absolutePath, outline);
      const entry = await api.stickerSave({
        bytes,
        width,
        height,
        sourcePath,
        sourceLabel: sourceLabel || fileName(sourcePath) || null,
        name: name.trim() || null,
        instanceIndex: inst.index,
        outlineWidth: outline.width,
        outlineColor: outline.color,
      });
      // Reset state for next extraction
      api.stickerCleanupScratch(scratchDir);
      setInstances([]);
      setName("");
      setPhase("idle");
      onSaved(entry);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!aliveRef.current) {
        api.stickerCleanupScratch(scratchDir);
        pushToast?.({ title: t("saveFailed"), message, ttl: 6000 });
        return;
      }
      previousScratchRef.current = scratchDir; // to be tried again
      setError({ of: "save", text: message });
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

        {error && error.of !== "save" && <Failure>{error.text}</Failure>}

        {phase !== "idle" && phase !== "detecting" && instances.length > 0 && (
          <>
            <Section
              label={t("detected", { count: instances.length })}
              action={(
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={busy}
                  className="-my-1 -mr-1 flex h-5 w-5 items-center justify-center rounded text-muted2 hover:bg-hover hover:text-text disabled:opacity-60"
                  aria-label={t("startOver")}
                  title={t("startOver")}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            >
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

            {/* Not `disabled`: from the keys, the focus stays on it until it is handed on. */}
            <button
              ref={placeRef}
              type="button"
              data-testid="place-cutout"
              onClick={handlePlace}
              aria-disabled={busy || undefined}
              className="mb-4 flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border/60 bg-app text-[11px] text-text transition-colors hover:border-[rgb(var(--accent-color))] hover:bg-hover aria-disabled:cursor-default aria-disabled:opacity-60"
            >
              {phase === "placing" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {phase === "placing" ? t("placing") : t("placeOnPhoto")}
            </button>

            {/* The library's sticker alone has the outline and the name. */}
            <Section label={t("saveAsSticker")}>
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
              <div className="flex items-center gap-1.5">
                <TextInput
                  size="md"
                  value={name}
                  onChange={setName}
                  placeholder={t("stickerName")}
                  className="min-w-0 flex-1"
                />
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={busy}
                  className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-[rgb(var(--accent-color))] px-3 text-[11px] font-medium text-accentInk transition-all hover:brightness-110 disabled:opacity-60"
                >
                  {phase === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {phase === "saving" ? t("saving") : t("saveSticker")}
                </button>
              </div>
              {error?.of === "save" && <Failure>{error.text}</Failure>}
            </Section>
          </>
        )}
      </div>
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


function Section({ label, action = null, children }) {
  return (
    <div className="mb-3">
      <div className="mb-1.5 flex items-center justify-between">
        <h4 className="text-[9px] uppercase tracking-wider text-muted3">{label}</h4>
        {action}
      </div>
      {children}
    </div>
  );
}

function Failure({ children }) {
  return (
    <div className="my-3 rounded-md bg-[rgb(var(--error-color)/0.08)] px-2 py-1.5 text-[10px] text-[rgb(var(--error-color))]">
      {children}
    </div>
  );
}


/* ─── Outline preview ───────────────────────────────────────── */

// The cut-out with its outline as the library's file will have it (bakeOutline), made
// as large as the box: the outline is as thick, against the picture, as it will be.
function OutlinePreview({ src, width, color }) {
  const canvasRef = useRef(null);
  const [loaded, setLoaded] = useState(null);
  const [side, setSide] = useState(0);
  const picture = loaded?.src === src ? loaded.image : null;

  useEffect(() => {
    let live = true;
    loadImage(src).then((image) => { if (live) setLoaded({ src, image }); }, () => {});
    return () => { live = false; };
  }, [src]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => setSide(entry.contentRect.width));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!picture || !(side > 0) || typeof canvas?.getContext !== "function") return;
    drawOutlinePreview(canvas, picture, { width, color, side, dpr: window.devicePixelRatio || 1 });
  }, [picture, side, width, color]);

  return <canvas ref={canvasRef} data-outline-preview="" className="block h-full w-full" />;
}
