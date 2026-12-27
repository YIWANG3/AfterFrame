// The inspector for a shape (a rectangle, an ellipse, a line, …): what it is filled and stroked
// with, what its outline has of its own, how deep in the photo it is, and its shadow. A line is
// its stroke, which can't be turned off.

import { useTranslation } from "react-i18next";
import { SHAPE_CORNERS, isLine } from "../../../../shared/editDocument.mjs";
import { SliderRow, Toggle } from "../../../ui";
import { hasCorners, lookOfKind, shapeSize, strokeOf } from "../shapes";
import { toggledFill, toggledStroke } from "../textState";
import { FieldCell, Section, dottedRow } from "./controls";
import DepthSection from "./DepthSection";
import { PaintRow, ShadowFieldRow, StrokeFieldRow } from "./PaintRow";
import { paintFromFields, paintToFields } from "./textPanelLogic";

const NO_GRADIENT = { from: "#ffffff", fromOpacity: 1, to: "#000000", toOpacity: 1, angle: 90 };

// `dotOf(group, field)`: LayerInspector's, a template's shape's dots.
export default function ShapeLayerInspector({ layer, update, depth = null, dotOf = () => null }) {
  const { t } = useTranslation("editor");
  const set = (patch) => update(layer.id, patch);
  const line = isLine(layer);
  const isFilled = layer.fillEnabled !== false;
  const { w, h } = shapeSize(layer);
  // What the renderer draws for one that says nothing of it.
  const own = lookOfKind(layer.shape, w);
  const roundest = Math.max(1, Math.round(Math.min(w, h) / 2), layer.cornerRadius ?? 0);
  const cells = [
    hasCorners(layer) && { group: "corner", field: "cornerRadius", value: layer.cornerRadius ?? 0, min: 0, max: roundest },
    ...["sides", "points"].map((field) => own[field] && {
      group: "corners", field, value: layer[field] ?? own[field], min: SHAPE_CORNERS[0], max: SHAPE_CORNERS[1], write: Math.round,
    }),
    own.inner && { group: "inner", field: "inner", value: Math.round((layer.inner ?? own.inner) * 100), min: 1, max: 100, write: (v) => v / 100 },
  ].filter(Boolean);

  return (
    <>
      {!line && (
        <Section label={t("text.fill")} dot={dotOf("fill", t("text.fill"))} right={<Toggle on={isFilled} label={t("text.fill")} onChange={() => set(toggledFill(layer))} />}>
          {isFilled && (
            <PaintRow
              label={t("text.fill")}
              paint={paintFromFields(layer, "fill")}
              availableModes={["solid", "gradient"]}
              onUpdate={(patch) => set(paintToFields(patch, "fill"))}
              opacityValue={layer.fillMode === "gradient" ? undefined : layer.fillOpacity ?? 100}
              onOpacityChange={layer.fillMode === "gradient" ? undefined : (v) => set({ fillOpacity: v })}
            />
          )}
        </Section>
      )}

      <Section
        label={t("text.stroke")}
        dot={dotOf("stroke", t("text.stroke"))}
        right={line ? null : <Toggle on={!!layer.strokeEnabled} label={t("text.stroke")} onChange={() => set(toggledStroke(layer))} />}
      >
        {(line || layer.strokeEnabled) && (
          <StrokeFieldRow
            label={t("text.stroke")}
            paint={{ mode: "solid", color: layer.strokeColor || "#ffffff", opacity: (layer.strokeOpacity ?? 100) / 100, gradient: NO_GRADIENT }}
            availableModes={["solid"]}
            onPaintUpdate={({ color, opacity }) => {
              const patch = { ...(color !== undefined && { strokeColor: color }), ...(opacity !== undefined && { strokeOpacity: Math.round(opacity * 100) }) };
              if (Object.keys(patch).length) set(patch);
            }}
            width={strokeOf(layer)}
            maxWidth={200}
            onWidthChange={(v) => set({ strokeWidth: line ? Math.max(1, v) : v })}
          />
        )}
      </Section>

      <Section label={t("shape.appearance")}>
        {cells.length > 0 && (
          <div className="mb-1 grid grid-cols-3 gap-2">
            {cells.map(({ group, field, write = (v) => v, ...cell }) => (
              <FieldCell key={field} label={t(`shape.${field}`)} dot={dotOf(group, t(`shape.${field}`))} onChange={(v) => set({ [field]: write(v) })} {...cell} />
            ))}
          </div>
        )}
        {dottedRow(
          <SliderRow label={t("text.opacity")} min={0} max={100} value={layer.opacity ?? 100} onChange={(v) => set({ opacity: v })} suffix="%" />,
          dotOf("opacity", t("text.opacity")),
        )}
      </Section>

      {depth && <DepthSection layer={layer} {...depth} />}

      <Section label={t("text.shadow")} dot={dotOf("shadow", t("text.shadow"))} right={
        <Toggle on={!!layer.shadow} label={t("text.shadow")} onChange={() => set({ shadow: !layer.shadow })} />
      }>
        {layer.shadow && <ShadowFieldRow layer={layer} onChange={set} />}
      </Section>
    </>
  );
}
