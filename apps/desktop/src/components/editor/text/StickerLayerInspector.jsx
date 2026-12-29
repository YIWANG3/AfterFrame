// The inspector for a sticker layer: size and opacity, a handwriting
// sticker's re-editable fill, depth position, outline, shadow and glow.

import { useTranslation } from "react-i18next";
import { SliderRow, Toggle } from "../../../ui";
import { localFileUrl as mediaUrlFor } from "../../../utils/format";
import LogoColors from "../components/frame/LogoColors";
import { cornersOf } from "../doc/pictureEdits";
import { handwritingOf, inkFields, isHandwriting, logoRefOfPicture } from "../doc/pictures";
import { handwritingAlphaFromUrl, colorizeHandwriting } from "../render/handwritingMatte";
import { layerKeyOf } from "../textState";
import { dottedRow, Section } from "./controls";
import DepthSection from "./DepthSection";
import { PaintRow, StrokeFieldRow, ShadowFieldRow } from "./PaintRow";
import GlowSection from "./GlowSection";
import { mergeHandwritingPatch } from "./textPanelLogic";

// Handwriting stickers keep the raw black-on-white generation around, so fill
// is re-editable after placement: merge the PaintRow patch into the stored
// fill, re-colorize the memoized alpha, and swap the ink the sticker is drawn of.
//
// The first time that has to read and matte the raw generation; a color-picker
// drag fires per pointer event, and each run ends in a full-res PNG encode
// (toDataURL). So there is one run per layer at a time, and what is picked
// while it waits is merged into it.
const pendingHandwritingFill = new Map(); // layerKeyOf → what is picked

async function applyHandwritingFill(id, rawPath, patch, update) {
  const key = layerKeyOf(id);
  const waiting = pendingHandwritingFill.get(key);
  pendingHandwritingFill.set(key, mergeHandwritingPatch(waiting, patch));
  if (waiting) return;
  let alpha;
  let picked;
  try {
    alpha = await handwritingAlphaFromUrl(mediaUrlFor(rawPath));
  } finally {
    picked = pendingHandwritingFill.get(key);
    pendingHandwritingFill.delete(key);
  }
  // On the layer as it is by now, if it is there: what else was done meanwhile stays. Not on
  // one of another document's that has its id. Who writes it can ask twice, of the same node:
  // the ink is encoded once.
  let ink = null;
  if (alpha && key === layerKeyOf(id)) update(id, (node, blobs) => inkFields(ink ??= inkIn(handwritingOf(node), alpha, picked), blobs), ["tint", "pixels"]);
}

function inkIn(handwriting, alpha, patch) {
  const fill = { ...(handwriting.fill || { mode: "solid", color: "#ffffff" }) };
  const g = patch.gradient || {};
  if (patch.mode !== undefined) fill.mode = patch.mode;
  if (patch.color !== undefined) fill.color = patch.color;
  if (patch.opacity !== undefined) fill.opacity = Math.round(patch.opacity * 100);
  for (const k of ["from", "fromOpacity", "to", "toOpacity", "angle"]) {
    if (g[k] !== undefined) fill[k] = g[k];
  }
  if (fill.mode === "gradient" && fill.from === undefined) {
    Object.assign(fill, { from: "#ffd76a", fromOpacity: 1, to: "#ff7a59", toOpacity: 1, angle: 90 });
  }
  // With the size of this ink, which is what the layer is laid out by (layout.pictureShapeOf):
  // the ink it had, unless the file or how it is cut out is another by now.
  return {
    dataUrl: colorizeHandwriting(alpha, fill).toDataURL("image/png"), natural: { w: alpha.width, h: alpha.height },
    handwriting: { ...handwriting, fill },
  };
}

// `dotOf(group, field)`: LayerInspector's, a template's logo's dots. Its picture has no control
// here: the dot of it is the section's, over its size. `logoColor`: { colorOf(id), onColor(id, color) }
// (state/useLogoColor.js), of a logo that can be in another colour.
export default function StickerLayerInspector({ layer, update, depth = null, dotOf = () => null, logoColor = null }) {
  const { t } = useTranslation("editor");
  const hasOutline = (layer.outlineWidth || 0) > 0;
  const { rawPath, fill: hwFill } = isHandwriting(layer) ? handwritingOf(layer) : {};
  // A picture's, as the photo has them: a logo and handwriting have no corners of their own.
  const hasCorners = !layer.element && !rawPath && !logoRefOfPicture(layer);
  // Against the output's width, so a crop with margins can show a sticker past
  // the usual 2..200: the range reaches as far as it is.
  const sizePct = Math.round(layer.width * 100);
  const color = logoColor?.colorOf(layer.id) ?? null;
  return (
    <>
      {color && (
        <Section label={t("text.color")}>
          <LogoColors key={layer.id} value={color} onPick={(picked) => logoColor.onColor(layer.id, picked)} />
        </Section>
      )}
      <Section label={t("text.transform")} dot={dotOf("logo", t("layers.names.logo"))}>
        {dottedRow(
          <SliderRow label={t("text.size")} min={Math.max(1, Math.min(2, sizePct))} max={Math.max(200, sizePct)} holdRange value={sizePct} onChange={(v) => update(layer.id, { width: v / 100 })} suffix="%" />,
          dotOf("height", t("text.size")),
        )}
        {dottedRow(
          <SliderRow label={t("text.opacity")} min={0} max={100} value={layer.opacity ?? 100} onChange={(v) => update(layer.id, { opacity: v })} suffix="%" />,
          dotOf("opacity", t("text.opacity")),
        )}
        {hasCorners && (
          <SliderRow label={t("border.radius")} min={0} max={100} value={layer.style?.radius ?? 0} onChange={(v) => update(layer.id, cornersOf(layer, v))} testId="picture-radius" />
        )}
      </Section>

      {/* Fill — handwriting stickers only: re-colorized from the cached raw
          generation, same controls as the text fill. */}
      {rawPath && (
        <Section label={t("text.fill")}>
          <PaintRow
            label={t("text.fill")}
            paint={{
              mode: hwFill?.mode === "gradient" ? "gradient" : "solid",
              color: hwFill?.color ?? "#ffffff",
              opacity: (hwFill?.opacity ?? 100) / 100,
              gradient: {
                from: hwFill?.from ?? "#ffd76a",
                fromOpacity: hwFill?.fromOpacity ?? 1,
                to: hwFill?.to ?? "#ff7a59",
                toOpacity: hwFill?.toOpacity ?? 1,
                angle: hwFill?.angle ?? 90,
              },
            }}
            availableModes={["solid", "gradient"]}
            onUpdate={(patch) => { void applyHandwritingFill(layer.id, rawPath, patch, update); }}
            opacityValue={layer.opacity ?? 100}
            onOpacityChange={(v) => update(layer.id, { opacity: v })}
          />
        </Section>
      )}

      {depth && <DepthSection layer={layer} {...depth} />}

      {/* Outline — same shape as text Stroke (StrokeFieldRow handles both) */}
      <Section label={t("text.outline")} dot={dotOf("outline", t("text.outline"))} right={
        <Toggle on={hasOutline} label={t("text.outline")} onChange={() => update(layer.id, { outlineWidth: hasOutline ? 0 : 8 })} />
      }>
        {hasOutline && (
          <StrokeFieldRow
            label={t("text.outline")}
            paint={{
              mode: "solid",
              color: layer.outlineColor || "#ffffff",
              opacity: (layer.outlineOpacity ?? 100) / 100,
              gradient: { from: "#fff", fromOpacity: 1, to: "#000", toOpacity: 1, angle: 90 },
            }}
            availableModes={["solid"]}
            onPaintUpdate={(patch) => {
              const next = {};
              if (patch.color !== undefined) next.outlineColor = patch.color;
              if (patch.opacity !== undefined) next.outlineOpacity = Math.round(patch.opacity * 100);
              if (Object.keys(next).length) update(layer.id, next);
            }}
            width={layer.outlineWidth}
            maxWidth={200}
            onWidthChange={(v) => update(layer.id, { outlineWidth: v })}
          />
        )}
      </Section>

      <Section label={t("text.shadow")} dot={dotOf("shadow", t("text.shadow"))} right={
        <Toggle on={layer.shadow} label={t("text.shadow")} onChange={() => update(layer.id, { shadow: !layer.shadow })} />
      }>
        {layer.shadow && (
          <ShadowFieldRow layer={layer} onChange={(patch) => update(layer.id, patch)} />
        )}
      </Section>

      <GlowSection layer={layer} update={update} dot={dotOf("glow", t("text.glow"))} />
    </>
  );
}
