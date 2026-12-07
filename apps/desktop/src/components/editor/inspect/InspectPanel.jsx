// Properties' right card (docs/edit-document.md 8.3, U2): the panel of what is selected
// (panelOf.js). The artboard's, with nothing selected, is the Frame tool's (ArtboardInspector);
// the photo's has Crop, the LUT and the scene depth; the template's instance its templates and
// camera; one layer its inspector, a template's element with the template's row over it; two
// or more the align bar over those that can be aligned. Each is one scroll body of the same
// height and a footer, so the card keeps its size from one to the next. Reset, of the artboard
// and the instance, takes the template off (as Clear); the others have Undo and Redo only.

import { useTranslation } from "react-i18next";
import { Undo2, Redo2, RotateCcw } from "lucide-react";
import FooterButton from "../components/FooterButton";
import { isOverlayLayer } from "../layerStack";
import { AlignBar } from "../text/controls";
import LayerInspector from "../text/LayerInspector";
import { useRememberTextStyle } from "../text/textStyleMemory";
import ArtboardInspector from "./ArtboardInspector";
import ImageInspector from "./ImageInspector";
import InstanceInspector from "./InstanceInspector";
import TemplateHeader from "./TemplateHeader";
import { sectionsOf } from "./panelOf";

/** Of the layers selected, those the align bar moves: all but a wash, which covers the
 *  photo and has no place of its own. */
export const alignable = (layers) => layers.filter((layer) => !isOverlayLayer(layer));

/**
 * @param {object} props
 *   panel: panelOf's, "artboard" | "image" | "instance" | "layer" | "multi"
 *   artboard: ArtboardInspector's props, which InstanceInspector's are of
 *   image: ImageInspector's props
 *   layer: the layer inspected (layer panel), in the numbers the panel shows; inspector:
 *     LayerInspector's other props (onPatchCoalesced, hasSceneDepth, onDepthPosition, elementOf, …)
 *   template: of a template's element, TemplateHeader's props; null of any other layer
 *   isAttached(id), styleBasis: as the Text panel's, for the look of a text kept for the next
 *   selected: the layers selected (multi), in the numbers the panel shows; onAlign(patches):
 *     one step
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
  selected = [],
  onAlign,
  onReset,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) {
  const { t } = useTranslation("editor");
  const aligned = panel === "multi" ? alignable(selected) : [];
  const sections = sectionsOf(panel, {
    camera: !!artboard.canvasMockup, element: !!template, lut: !!image.hasLut, align: aligned.length >= 2,
  });
  useRememberTextStyle(panel === "layer" ? layer : null, isAttached, styleBasis);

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
              <LayerInspector layer={layer} {...inspector} />
            </>
          )}
          {sections.includes("align") && (
            <div className="border-b border-border/60 px-4 py-3">
              <AlignBar layers={aligned} onPatch={onAlign} />
            </div>
          )}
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
