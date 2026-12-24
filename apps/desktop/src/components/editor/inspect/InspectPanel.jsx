// Properties' right card (docs/edit-document.md 8.3, U2): the panel of what is selected
// (panelOf.js). The artboard's, with nothing selected, is the Frame tool's (ArtboardInspector);
// the photo's has the tools of its own, its versions and the scene depth; the template's
// instance its templates and camera; one layer its inspector, a template's element with the
// template's row over it, a text the looks to choose from (text/PresetStrip.jsx); a group its
// opacity, two or more theirs and the align bar (SelectionSection). Each is one scroll body of
// the same height and a footer, so the card keeps its size from one to the next. Reset, of the
// artboard and the instance, takes the template off (as Clear); the others have Undo and Redo
// only.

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
 *   isAttached(id), styleBasis: as the Text panel's, for the look of a text kept for the next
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
    camera: !!artboard.canvasMockup, element: !!template, lut: !!image.hasLut, versions: !!image.versions, align: !!align, opacity: !!opacity,
  });
  useRememberTextStyle(panel === "layer" ? layer : null, isAttached, styleBasis);
  const update = useLayerUpdate(inspector.onPatchCoalesced);

  if (panel === "artboard") return <ArtboardInspector {...artboard} onReset={onReset} onUndo={onUndo} onRedo={onRedo} canUndo={canUndo} canRedo={canRedo} />;

  return (
    <>
      <div className="relative h-[calc(100vh-10rem)]">
        <div className="h-full overflow-y-auto">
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
