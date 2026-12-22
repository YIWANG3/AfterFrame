// The Frame panel's artboard: its ratio (null: the photo's) and a button that turns it the
// other way round, the margins around the photo (four scrub inputs with a link: linked moves
// all four together, an asymmetric margin unlinks them), the background (a colour, a
// gradient, or made from the photo: its colours or a blur of it), the photo's corners, shadow
// and inner border, the size it is exported at, and Split, which opens that tool. Margins are fractions
// of the photo's short edge; a scrub, or a drag of a slider or in the colour picker, is live,
// and one step when it is let go of.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, Link2Off, PanelTop, PanelBottom, PanelLeft, PanelRight, RectangleHorizontal, RectangleVertical } from "lucide-react";
import { Chip, NumberInput, SliderRow } from "../../../../ui";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { COLOR_SWATCHES } from "../../textState";
import { bgToCss, gradientToCss } from "../../render/canvasHelpers";
import { DEFAULT_BG_BLUR, bgUsesPhoto, paletteGradient } from "../../render/frameBackdrop";
import { CANVAS_ASPECTS } from "../../imageMath";
import { patchPhotoStyle } from "../../photoStyle";
import { SegGroup } from "../../text/controls";
import ToolRow from "../../inspect/ToolRow";
import InnerBorderRows from "./InnerBorderRows";

const EDGE_KEYS = ["top", "bottom", "left", "right"];
const EDGE_ICON = { top: PanelTop, bottom: PanelBottom, left: PanelLeft, right: PanelRight };
const EDGES = EDGE_KEYS.map((edge) => [edge, EDGE_ICON[edge]]);
const toPct = (v) => Math.round((v || 0) * 100);
const DEFAULT_GRAD = { from: "#ffffff", to: "#000000", fromOpacity: 1, toOpacity: 1, angle: 180 };
// Backgrounds made from the photo itself, in the order the row shows them.
const PHOTO_BGS = ["palette", "blur"];

// The long edges the export size offers besides the photo's own and one typed in.
const EXPORT_EDGES = [2048, 4096];
// The least long edge one typed in can be.
const LEAST_EDGE = 256;

/** Which of the export size's chips a scale (board.export.scale) is: "native", a long edge
 *  of EXPORT_EDGES ("2048"), or "custom" for any other: one typed in, or an agent's width
 *  or factor. */
export function exportChoiceOf(scale) {
  if (!scale || scale.mode === "native") return "native";
  return scale.mode === "long-edge" && EXPORT_EDGES.includes(scale.px) ? String(scale.px) : "custom";
}

export default function ArtboardSection({
  pad, onPad, onPadCommit, bg, onBg, onBgCommit, aspect = null, onAspect, photo = null, onPhoto, onPhotoCommit, palette = null, paletteNow,
  // Which ratio cell the artboard is, and whether the other way round (orientationOf); null:
  // by `aspect` alone. `landscape`: wider than tall, which the button turns upright.
  // `rotateLocked`: a camera is around the photo, which its own Holding turns.
  orientation = null, landscape = false, onRotate, rotateLocked = false,
  // The export's scale as it is asked (board.export.scale), the size it is saved at ("3000
  // × 2000") and that size's long edge, and the long edge it is never larger than
  // (exportLimitOf); null where not known.
  exportScale = null, exportSize = null, exportEdge = null, exportLimit = null, onExportScale,
  // Split opened from here (丙 15), given the button pressed; none: no row.
  onSplit,
}) {
  const { t } = useTranslation("editor");
  const [linked, setLinked] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The scale (as JSON) the Custom chip was opened on, its box shown before anything is
  // typed in it; none once a size is chosen, and closed by itself once the scale is another.
  const [typingOn, setTypingOn] = useState(null);
  const swatchRef = useRef(null);
  const p = pad || { top: 0, right: 0, bottom: 0, left: 0 };
  // An asymmetric pad (e.g. a bottom-bar preset) auto-unlinks the edges —
  // otherwise the first linked edit would flatten the preset's layout to a
  // uniform border.
  const edgesEqual = (p.top || 0) === (p.right || 0) && (p.top || 0) === (p.bottom || 0) && (p.top || 0) === (p.left || 0);
  useEffect(() => { if (!edgesEqual) setLinked(false); }, [edgesEqual]);
  const bgMode = bg?.mode === "gradient" ? "gradient" : "solid";
  const photoBg = bgUsesPhoto(bg) ? bg.mode : null;
  const bgColor = bg?.color || "#ffffff";
  const grad = bg?.gradient || DEFAULT_GRAD;
  // The swatch's CSS; the artboard draws the background on its canvas (composeArtboard).
  const swatchBg = bgToCss(photoBg ? { color: bgColor } : (bg || { color: bgColor }));
  const photoStyle = { radius: 0, shadow: 0, ...(photo || {}) };
  const setPhoto = (patch) => onPhoto?.(patchPhotoStyle(photo, patch));
  // A ratio the other way round lights the cell it is the other way of.
  const lit = (key) => (orientation ? orientation.cell === (key || "photo") : (aspect ?? null) === key);
  const TurnIcon = landscape ? RectangleVertical : RectangleHorizontal;

  const scaleKey = JSON.stringify(exportScale ?? null);
  const typing = typingOn === scaleKey;
  const chosen = typing ? "custom" : exportChoiceOf(exportScale);
  const chooseScale = (scale) => {
    setTypingOn(null);
    onExportScale(scale);
  };

  return (
    <div className="flex flex-col gap-3.5" data-frame-canvas="true">
      {onAspect && (
        <div className="flex items-center gap-2" data-frame-aspect="true">
          <span className="min-w-[48px] text-[10px] text-muted2">{t("border.aspect")}</span>
          <SegGroup
            className="min-w-0 flex-1"
            options={[null, ...CANVAS_ASPECTS].map((key) => ({
              key: key || "photo",
              label: key || t("border.aspectPhoto"),
              active: lit(key),
              onClick: () => onAspect(key),
            }))}
          />
          {onRotate && (
            // Not dimmed past taking the pointer: its title says why it can't be pressed.
            <button
              type="button"
              data-testid="artboard-rotate"
              aria-label={t("artboard.rotate")}
              title={rotateLocked ? t("artboard.rotateCamera") : t("artboard.rotate")}
              aria-pressed={!!orientation?.inverted}
              disabled={rotateLocked}
              onClick={onRotate}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors disabled:cursor-default disabled:opacity-40 ${
                orientation?.inverted
                  ? "border-[rgb(var(--accent-color)/0.5)] bg-[rgb(var(--accent-color)/0.12)] text-[rgb(var(--accent-color))]"
                  : "border-border/60 text-muted enabled:hover:bg-hover enabled:hover:text-text"
              }`}
            >
              <TurnIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[10px] text-muted2">
          <span>{t("border.margin")}</span>
          <button
            type="button"
            title={linked ? t("border.linked") : t("border.unlinked")}
            aria-pressed={linked}
            onClick={() => setLinked((v) => !v)}
            className={`flex h-5 w-5 items-center justify-center rounded transition ${linked ? "bg-[rgb(var(--accent-color)/0.16)] text-[rgb(var(--accent-color))]" : "text-muted2 hover:bg-hover hover:text-text"}`}
          >
            {linked ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
          </button>
        </div>
        <div className="flex items-center justify-between gap-1">
          {EDGE_KEYS.map((edge) => {
            const Icon = EDGE_ICON[edge];
            return (
              <div key={edge} className="flex items-center gap-1" title={t(`border.${edge}`)}>
                <Icon className="h-3 w-3 shrink-0 text-muted2" />
                <NumberInput
                  drag
                  className="w-9"
                  min={0} max={100}
                  value={toPct(p[edge])}
                  onChange={(v) => {
                    const f = v / 100;
                    onPad(linked ? { top: f, right: f, bottom: f, left: f } : { [edge]: f });
                  }}
                  onCommit={onPadCommit}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-[48px] text-[10px] text-muted2">{t("border.background")}</span>
          <div className="flex items-center gap-1.5">
            {["#ffffff", "#000000", "#f2f2f2"].map((c) => (
              <button
                key={c} type="button" data-bg-color={c}
                onClick={() => onBg({ mode: "solid", color: c })}
                className={`h-[18px] w-[18px] rounded-full border transition ${
                  !photoBg && bgMode === "solid" && bgColor.toLowerCase() === c ? "border-[rgb(var(--accent-color))] ring-1 ring-[rgb(var(--accent-color))]" : "border-border/70 hover:border-muted"
                }`}
                style={{ background: c }}
              />
            ))}
            <button
              ref={swatchRef} type="button" title={t("text.editColor")}
              onClick={() => setPickerOpen((v) => !v)}
              className="swatch-custom ml-0.5 h-[18px] w-[18px] cursor-pointer rounded-full border border-border/70"
              style={{ background: swatchBg, "--swatch-r": "999px" }}
            />
          </div>
          {pickerOpen && (
            <ColorPickerPopover
              anchorEl={swatchRef.current}
              // One closed in the middle of a drag (Escape) keeps what it had come to.
              onClose={() => { setPickerOpen(false); onBgCommit?.(); }}
              onCommit={onBgCommit}
              color={bgColor}
              onChange={(hex) => onBg({ ...bg, mode: "solid", color: hex }, { live: true })}
              presets={COLOR_SWATCHES}
              availableModes={["solid", "gradient"]}
              mode={photoBg ? "solid" : bgMode}
              // From the photo-colour background, "gradient" starts as an
              // editable copy of it, as it is now.
              onModeChange={(m) => {
                const colors = photoBg === "palette" ? paletteNow?.() : null;
                onBg({ ...bg, mode: m, gradient: colors ? paletteGradient(colors) : bg?.gradient || DEFAULT_GRAD });
              }}
              gradient={grad}
              onGradientChange={(patch) => onBg({ ...bg, mode: "gradient", gradient: { ...grad, ...patch } }, { live: true })}
              multiStop
            />
          )}
        </div>
        <div className="flex items-center gap-1 pl-[56px]" data-frame-photo-bg="true">
          {PHOTO_BGS.map((mode) => {
            const on = photoBg === mode;
            return (
              <button
                key={mode}
                type="button"
                data-bg-mode={mode}
                aria-pressed={on}
                onClick={() => onBg(on ? bg : { mode, ...(mode === "palette" ? {} : { blur: bg?.blur ?? DEFAULT_BG_BLUR }) })}
                className={`flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors ${
                  on
                    ? "border-[rgb(var(--accent-color)/0.5)] bg-[rgb(var(--accent-color)/0.1)] text-[rgb(var(--accent-color))]"
                    : "border-border/60 text-muted hover:border-border hover:text-text"
                }`}
              >
                {mode === "palette" && palette && (
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: gradientToCss(paletteGradient(palette)) }}
                  />
                )}
                {t(`border.bg.${mode}`)}
              </button>
            );
          })}
        </div>
      </div>

      {/* One slider stack, so blur → corners → shadow → border sit evenly apart. */}
      {(photoBg === "blur" || onPhoto) && (
        <div className="flex flex-col gap-1.5" data-frame-sliders="true">
          {photoBg === "blur" && (
            <SliderRow
              compact
              label={t("border.blur")}
              min={0} max={100}
              value={bg.blur ?? DEFAULT_BG_BLUR}
              onChange={(v) => onBg({ ...bg, blur: v }, { live: true })}
              onCommit={(v) => onBg({ ...bg, blur: v })}
              testId="frame-bg-blur"
            />
          )}
          {onPhoto && (
            <div className="flex flex-col gap-1.5" data-frame-photo-style="true">
              <SliderRow
                compact
                label={t("border.radius")}
                min={0} max={100}
                value={photoStyle.radius}
                onChange={(v) => setPhoto({ radius: v })}
                onCommit={() => onPhotoCommit?.()}
                testId="frame-photo-radius"
              />
              <SliderRow
                compact
                label={t("border.shadow")}
                min={0} max={100}
                value={photoStyle.shadow}
                onChange={(v) => setPhoto({ shadow: v })}
                onCommit={() => onPhotoCommit?.()}
                testId="frame-photo-shadow"
              />
              <InnerBorderRows photo={photo} onPhoto={onPhoto} onPhotoCommit={onPhotoCommit} edges={EDGES} />
            </div>
          )}
        </div>
      )}

      {onExportScale && (
        <div className="flex flex-col gap-1.5" data-export="true">
          <div className="flex items-center justify-between text-[10px] text-muted2">
            <span>{t("artboard.export")}</span>
            {exportSize && <span className="tabular-nums" data-export-pixels="true">{exportSize}</span>}
          </div>
          <div className="grid grid-cols-2 gap-1">
            <Chip variant="option" on={chosen === "native"} aria-pressed={chosen === "native"} data-export-size="native" onClick={() => chooseScale({ mode: "native" })}>
              {t("artboard.exportNative")}
            </Chip>
            {EXPORT_EDGES.map((px) => {
              const on = chosen === String(px);
              // Past the photo's own size it would be that size: not offered, but the one
              // chosen stays as it is, the size it comes to beside it.
              const larger = exportLimit != null && px > exportLimit && exportChoiceOf(exportScale) !== String(px);
              return (
                <Chip
                  key={px} variant="option" on={on} aria-pressed={on} data-export-size={px}
                  disabled={larger} title={larger ? t("artboard.exportLarger") : undefined}
                  onClick={() => chooseScale({ mode: "long-edge", px })}
                >
                  {t("artboard.exportLongEdge", { px })}
                </Chip>
              );
            })}
            <Chip variant="option" on={chosen === "custom"} aria-pressed={chosen === "custom"} data-export-size="custom" onClick={() => setTypingOn(chosen === "custom" ? typingOn : scaleKey)}>
              {t("artboard.exportCustom")}
            </Chip>
          </div>
          {chosen === "custom" && (
            <NumberInput
              testId="export-px"
              ariaLabel={t("artboard.exportCustom")}
              className="w-16"
              suffix="px"
              // Opened by its chip, it is typed in at once; shown for a size there is, it waits.
              autoFocus={typing}
              min={Math.min(LEAST_EDGE, exportLimit ?? LEAST_EDGE)}
              max={exportLimit ?? undefined}
              value={exportEdge ?? exportScale?.px ?? null}
              onCommit={(value) => {
                const px = Math.round(value);
                if (px >= 1) chooseScale({ mode: "long-edge", px });
              }}
            />
          )}
        </div>
      )}

      {onSplit && <ToolRow testId="artboard-split" label={t("overlay.tools.split")} onOpen={onSplit} />}
    </div>
  );
}
