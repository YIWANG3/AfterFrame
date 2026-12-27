// How the photo lies in its frame, in the frame's panel: the ratio of the whole (null: the
// photo's) and a button that turns it the other way round, the margins around the photo (four
// scrub inputs with a link: linked moves all four together, an asymmetric margin unlinks them),
// the background (a colour, a gradient, or made from the photo: its colours or a blur of it)
// and, once anything is around the photo, its corners, shadow and border. Margins are fractions
// of the photo's short edge; a scrub, or a drag of a slider or in the colour picker, is live,
// and one step when it is let go of.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, Link2Off, RectangleHorizontal, RectangleVertical } from "lucide-react";
import { NumberInput, SliderRow } from "../../../../ui";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { COLOR_SWATCHES } from "../../textState";
import { backgroundMode, isOfPhoto } from "../../doc/canvasCommands";
import { bgToCss, gradientToCss } from "../../render/canvasHelpers";
import { DEFAULT_BG_BLUR, paletteGradient } from "../../render/frameBackdrop";
import { CANVAS_ASPECTS, aspectWords } from "../../imageMath";
import { SegGroup } from "../../text/controls";
import PhotoStyleSection from "../../inspect/PhotoStyleSection";
import { EDGES } from "./edges";

const toPct = (v) => Math.round((v || 0) * 100);
const DEFAULT_GRAD = { from: "#ffffff", to: "#000000", fromOpacity: 1, toOpacity: 1, angle: 180 };
const SWATCHES = [["white", "#ffffff"], ["black", "#000000"], ["lightGray", "#f2f2f2"]];
// Backgrounds made from the photo itself, in the order the row shows them.
const PHOTO_BGS = ["palette", "blur"];

export default function ArtboardSection({
  // The artboard's own (doc/commands.js boardOf): its size, of which the margins and the ratio
  // are here, and its background.
  size, onPad, onPadCommit, onAspect, fill = null, onFill, onFillCommit, palette = null, paletteNow,
  // Which ratio cell the artboard is, and whether the other way round (orientationOf); null:
  // by its ratio alone. `landscape`: wider than tall, which the button turns upright.
  // `rotateLocked`: a camera is around the photo, which its own Holding turns.
  orientation = null, landscape = false, onRotate, rotateLocked = false,
  // PhotoStyleSection's props, or null: nothing is around the photo, or it has a display's corners.
  photoStyle = null,
}) {
  const { t } = useTranslation("editor");
  const [linked, setLinked] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const swatchRef = useRef(null);
  const { pad: p, aspect } = size;
  // An asymmetric pad (e.g. a bottom-bar preset) auto-unlinks the edges —
  // otherwise the first linked edit would flatten the preset's layout to a
  // uniform border.
  const edgesEqual = (p.top || 0) === (p.right || 0) && (p.top || 0) === (p.bottom || 0) && (p.top || 0) === (p.left || 0);
  useEffect(() => { if (!edgesEqual) setLinked(false); }, [edgesEqual]);
  const bgMode = backgroundMode(fill) === "gradient" ? "gradient" : "solid";
  const photoBg = isOfPhoto(fill) ? fill.mode : null;
  const bgColor = fill?.color || "#ffffff";
  const grad = fill?.gradient || DEFAULT_GRAD;
  // What one that is no longer made of the photo keeps of what it was.
  const { kind: _kind, from: _from, mode: _mode, ...kept } = fill ?? {};
  // The swatch's CSS; the artboard draws the background on its canvas (composeArtboard).
  const swatchBg = bgToCss(fill && !photoBg ? fill : { kind: "solid", color: bgColor });
  // A ratio the other way round lights the cell it is the other way of.
  const lit = (key) => (orientation ? orientation.cell === (key || "photo") : aspectWords(aspect) === key);
  const TurnIcon = landscape ? RectangleVertical : RectangleHorizontal;

  return (
    <div className="flex flex-col gap-3.5" data-frame-canvas="true">
      {onAspect && (
        <div className="flex items-center gap-2" data-frame-aspect="true">
          <span className="min-w-[48px] text-[10px] text-muted2">{t("border.aspect")}</span>
          <SegGroup
            // The cells are as wide as their words need, and share what is left: of one
            // width, "Photo" had no room beside it.
            className="min-w-0 flex-1 [&>button]:flex-auto [&>button]:px-1"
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
        <div role="group" aria-label={t("border.margin")} className="flex items-center justify-between gap-1">
          {EDGES.map(([edge, Icon]) => (
            <div key={edge} className="flex items-center gap-1" title={t(`border.${edge}`)}>
              <Icon className="h-3 w-3 shrink-0 text-muted2" />
              <NumberInput
                drag
                className="w-9"
                ariaLabel={t(`border.${edge}`)}
                min={0} max={100}
                value={toPct(p[edge])}
                onChange={(v) => {
                  const f = v / 100;
                  onPad(linked ? { top: f, right: f, bottom: f, left: f } : { [edge]: f });
                }}
                onCommit={onPadCommit}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-[48px] text-[10px] text-muted2">{t("border.background")}</span>
          <div className="flex items-center gap-1.5">
            {SWATCHES.map(([name, c]) => {
              const isOn = !photoBg && bgMode === "solid" && bgColor.toLowerCase() === c;
              return (
                <button
                  key={c} type="button" data-bg-color={c}
                  aria-label={t(`border.bg.${name}`)}
                  aria-pressed={isOn}
                  onClick={() => onFill({ kind: "solid", color: c })}
                  className={`h-[18px] w-[18px] rounded-full border transition ${
                    isOn ? "border-[rgb(var(--accent-color))] ring-1 ring-[rgb(var(--accent-color))]" : "border-border/70 hover:border-muted"
                  }`}
                  style={{ background: c }}
                />
              );
            })}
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
              onClose={() => { setPickerOpen(false); onFillCommit?.(); }}
              onCommit={onFillCommit}
              color={bgColor}
              onChange={(hex) => onFill({ ...kept, kind: "solid", color: hex }, { live: true })}
              presets={COLOR_SWATCHES}
              availableModes={["solid", "gradient"]}
              mode={photoBg ? "solid" : bgMode}
              // A colour is the whole artboard's, opaque; the stops of a gradient have theirs.
              showOpacity={!photoBg && bgMode === "gradient"}
              // From the photo-colour background, "gradient" starts as an
              // editable copy of it, as it is now.
              onModeChange={(m) => {
                const colors = photoBg === "palette" ? paletteNow?.() : null;
                onFill({ ...kept, kind: m, gradient: colors ? paletteGradient(colors) : fill?.gradient || DEFAULT_GRAD });
              }}
              gradient={grad}
              onGradientChange={(patch) => onFill({ ...kept, kind: "gradient", gradient: { ...grad, ...patch } }, { live: true })}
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
                onClick={() => onFill(on ? fill : { kind: "derived", mode, ...(mode === "palette" ? {} : { blur: fill?.blur ?? DEFAULT_BG_BLUR }) })}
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

      {photoBg === "blur" && (
        <SliderRow
          compact
          label={t("border.blur")}
          min={0} max={100}
          value={fill.blur ?? DEFAULT_BG_BLUR}
          onChange={(v) => onFill({ ...fill, blur: v }, { live: true })}
          onCommit={(v) => onFill({ ...fill, blur: v })}
          testId="frame-bg-blur"
        />
      )}

      {photoStyle && <PhotoStyleSection {...photoStyle} />}
    </div>
  );
}
