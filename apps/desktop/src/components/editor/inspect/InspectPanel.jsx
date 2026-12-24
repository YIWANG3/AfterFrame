// Properties' right card (docs/edit-document.md 8.3, U2): the panel of what is selected
// (panelOf.js). With nothing selected it is the artboard's (ArtboardInspector); the photo's has
// the rows that open its pages and Crop, its versions, its corners and shadow and the scene
// depth; the template's instance its templates and camera; one layer its inspector, a
// template's element with the template's row over it, a text the looks to choose from
// (text/PresetStrip.jsx); a group its opacity, two or more theirs and the align bar
// (SelectionSection). Each is one body that scrolls, as high as the card leaves it, and a
// footer under it. Reset, of the artboard and the instance, takes the template off (as Clear);
// the others have Undo and Redo only.

import { useTranslation } from "react-i18next";
import { Undo2, Redo2, RotateCcw } from "lucide-react";
import FooterButton from "../components/FooterButton";
import { isTextLayer } from "../layerStack";
import LayerInspector, { useLayerUpdate } from "../text/LayerInspector";
import PresetStrip from "../text/PresetStrip";
import { useRememberTextStyle } from "../text/textStyleMemory";
import ArtboardInspector from "./ArtboardInspector";
import ImageInspector from "./ImageInspector";
import InstanceInspector from "./InstanceInspector";
import SelectionSection from "./SelectionSection";
import TemplateHeader from "./TemplateHeader";
import { sectionsOf } from "./panelOf";

/**
 * @param {object} props
 *   panel: panelOf's, "artboard" | "image" | "instance" | "layer" | "group" | "multi"
 *   artboard: ArtboardInspector's props, which InstanceInspector's are of
 *   image: ImageInspector's props
 *   layer: the layer inspected (layer panel), in the numbers the panel shows; inspector:
 *     LayerInspector's other props (onPatchCoalesced, hasSceneDepth, onDepthPosition, elementOf, …)
 *   template: of a template's element, TemplateHeader's props; null of any other layer
 *   isAttached(id): whether a layer is on the photo; styleBasis: what the sizes of a text are
 *     shown against (EditorOverlay's): for the look of a text on it, kept for the next one
 *   align, opacity: SelectionSection's, of a group or of two and more
 */
export default function InspectPanel({
  panel,
  artboard = {},
  image = {},
  layer = null,
  inspector = {},
  template = null,
  isAttached = () => true,
  styleBasis = "",
  align = null,
  opacity = null,
  onReset,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) {
  const { t } = useTranslation("editor");
  const sections = sectionsOf(panel, {
    camera: !!artboard.canvasMockup, element: !!template, lut: !!image.hasLut, versions: !!image.versions, style: !!image.style, align: !!align, opacity: !!opacity,
  });
  useRememberTextStyle(panel === "layer" ? layer : null, isAttached, styleBasis);
  const update = useLayerUpdate(inspector.onPatchCoalesced);

  if (panel === "artboard") return <ArtboardInspector {...artboard} onReset={onReset} onUndo={onUndo} onRedo={onRedo} canUndo={canUndo} canRedo={canRedo} />;

  return (
    <>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {panel === "instance" && <InstanceInspector {...artboard} />}
        {panel === "image" && <ImageInspector {...image} />}
        {panel === "layer" && (
          <>
            {sections.includes("template") && <TemplateHeader {...template} />}
            {isTextLayer(layer) && <PresetStrip value={layer.preset} onPick={({ name, style }) => update(layer.id, { ...style, preset: name })} />}
            <LayerInspector layer={layer} {...inspector} />
          </>
        )}
        <SelectionSection t={t} align={sections.includes("align") ? align : null} opacity={sections.includes("opacity") ? opacity : null} />
      </div>

      {/* Footer: Reset takes the template off, as Clear does, where the templates are. */}
      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        {panel === "instance" && <FooterButton icon={RotateCcw} label={t("text.reset")} onClick={onReset} />}
        <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} />
        <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} />
      </div>
    </>
  );
}
