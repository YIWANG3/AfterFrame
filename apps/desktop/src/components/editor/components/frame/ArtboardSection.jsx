// How the photo lies in its frame, in the frame's panel: the ratio of the whole (null: the
// photo's), the margins around the photo (EdgeInputs.jsx), and the background (a colour, a
// gradient, or made from the photo: its colours or a blur of it). Margins are fractions of the photo's short edge; a scrub, or a drag of a slider or in the colour picker, is live,
// and one step when it is let go of.

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ASPECTS, aspectRatioOf } from "../../../../../shared/aspectRatios.mjs";
import AspectChoice from "../../../AspectChoice";
import { SliderRow } from "../../../../ui";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { COLOR_SWATCHES } from "../../textState";
import { backgroundMode, isOfPhoto } from "../../doc/canvasCommands";
import { bgToCss, gradientToCss } from "../../render/canvasHelpers";
import { DEFAULT_BG_BLUR, paletteGradient } from "../../render/frameBackdrop";
import EdgeInputs from "./EdgeInputs";
import Swatch from "./Swatch";
import { EDGES } from "./edges";

const toPct = (v) => Math.round((v || 0) * 100);
const DEFAULT_GRAD = { from: "#ffffff", to: "#000000", fromOpacity: 1, toOpacity: 1, angle: 180 };
const SWATCHES = [["white", "#ffffff"], ["black", "#000000"], ["lightGray", "#f2f2f2"]];
// Backgrounds made from the photo itself, in the order the row shows them.
const PHOTO_BGS = ["palette", "blur"];
const named = (aspect) => ASPECTS.find((key) => Math.abs(aspectRatioOf(key) / aspectRatioOf(aspect) - 1) < 0.002) ?? null;

export default function ArtboardSection({
  // The artboard's own (doc/commands.js boardOf): its size, of which the margins and the ratio
  // are here, and its background.
  size, onPad, onPadCommit, onAspect, fill = null, onFill, onFillCommit, palette = null, paletteNow,
  // Which of the ratios it is (artboardCommands.orientationOf); null: by its words alone.
  orientation = null,
}) {
  const { t } = useTranslation("editor");
  const [pickerOpen, setPickerOpen] = useState(false);
  const swatchRef = useRef(null);
  const { aspect } = size;
  const bgMode = backgroundMode(fill) === "gradient" ? "gradient" : "solid";
  const photoBg = isOfPhoto(fill) ? fill.mode : null;
  const bgColor = fill?.color || "#ffffff";
  const grad = fill?.gradient || DEFAULT_GRAD;
  // What one that is no longer made of the photo keeps of what it was.
  const { kind: _kind, from: _from, mode: _mode, ...kept } = fill ?? {};
  // The swatch's CSS; the artboard draws the background on its canvas (composeArtboard).
  const swatchBg = bgToCss(fill && !photoBg ? fill : { kind: "solid", color: bgColor });
  // The photo's own the other way round, in numbers, is an older edit's: that ratio's then, if it has one.
  const isTurned = !orientation || orientation.inverted;
  const lit = !isTurned ? orientation.cell : aspect == null ? "photo" : named(aspect);

  return (
    <div className="flex flex-col gap-3.5" data-frame-canvas="true">
      {onAspect && (
        <div data-frame-aspect="true">
          <div className="mb-1.5 text-[10px] text-muted2">{t("overlay.aspectRatio")}</div>
          <AspectChoice
            label={t("overlay.aspectRatio")}
            options={[{ key: "photo", label: t("border.aspectPhoto") }, ...ASPECTS.map((key) => ({ key }))]}
            value={lit}
            onPick={(key) => onAspect(key === "photo" ? null : key)}
          />
        </div>
      )}
      <EdgeInputs
        label={t("border.margin")}
        values={Object.fromEntries(EDGES.map(([edge]) => [edge, toPct(size.pad[edge])]))}
        onChange={(patch) => onPad(Object.fromEntries(Object.entries(patch).map(([edge, v]) => [edge, v / 100])))}
        onCommit={onPadCommit}
      />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-[48px] text-[10px] text-muted2">{t("border.background")}</span>
          <div className="flex items-center gap-1.5">
            {SWATCHES.map(([name, c]) => {
              const isOn = !photoBg && bgMode === "solid" && bgColor.toLowerCase() === c;
              return <Swatch key={c} color={c} isOn={isOn} label={t(`border.bg.${name}`)} data-bg-color={c} onClick={() => onFill({ kind: "solid", color: c })} />;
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
    </div>
  );
}
