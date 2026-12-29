// Properties' right card (docs/edit-document.md 8.3): the panel of what is selected
// (panelOf.js). The frame's is all that is around the photo (FramePanel), the artboard's how the
// photo lies on it, the photo's its corners, shadow and border; one layer has its inspector, a text the looks to choose from (text/PresetStrip.jsx); a group its opacity, two or
// more theirs and the align bar (SelectionSection). Over each a row that says what it is of, and
// of what is in the frame, the way back to the frame's panel.

import { useTranslation } from "react-i18next";
import { Brush } from "lucide-react";
import PanelFooter from "../components/PanelFooter";
import PanelHeader from "../components/PanelHeader";
import ArtboardSection from "../components/frame/ArtboardSection";
import LayerInspector, { useLayerUpdate } from "../text/LayerInspector";
import PresetStrip from "../text/PresetStrip";
import { useRememberTextStyle } from "../text/textStyleMemory";
import FramePanel from "./FramePanel";
import PhotoStyleSection from "./PhotoStyleSection";
import SelectionSection from "./SelectionSection";
import ToolRow from "./ToolRow";

/**
 * @param {object} props
 *   panel: panelOf's, "frame" | "artboard" | "photo" | "layer" | "group" | "multi"
 *   title: what is selected, in words; count: how many, of two and more
 *   frame: FramePanel's props; artboard: { artboard: ArtboardSection's props, onDone(button) }
 *   photo: PhotoStyleSection's props, of the photo's panel
 *   layer: the node inspected (layer panel), in the numbers the panel shows; inspector:
 *     LayerInspector's other props (onPatchCoalesced, depth, elementOf, …)
 *   onOpenFrame(): of an element of the template, the frame's panel; null of any other
 *   handwriting: { hint, onOpen(button) }, of a text of the user's own: its words by an AI's hand
 *     instead (HandwritingModal); `hint`: what that takes, where this version lacks it, else null
 *   ownLook: ownLookOf it (text/textStyleMemory.js), of a text attached to the photo, whose look
 *     is kept for the next one; else null
 *   align, opacity: SelectionSection's, of a group or of two and more; null where the
 *     selection has none
 */
export default function InspectPanel({
  panel,
  title,
  frame = {},
  artboard = {},
  photo = null,
  layer = null,
  inspector = {},
  onOpenFrame = null,
  handwriting = null,
  ownLook = null,
  align = null,
  opacity = null,
}) {
  const { t } = useTranslation("editor");
  useRememberTextStyle(layer, panel === "layer" ? ownLook : null);
  const update = useLayerUpdate(inspector.onPatchCoalesced);

  if (panel === "frame") return <FramePanel {...frame} />;
  if (panel === "artboard") {
    return (
      <>
        <PanelHeader title={t("layers.artboard")} />
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="px-4 py-3"><ArtboardSection {...artboard.artboard} /></div>
        </div>
        <PanelFooter onDone={artboard.onDone} />
      </>
    );
  }

  return (
    <>
      <PanelHeader title={title} parent={onOpenFrame && { label: t("frame.back"), onOpen: onOpenFrame }} />
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {panel === "photo" && photo && <div className="px-4 py-3"><PhotoStyleSection {...photo} /></div>}
        {panel === "layer" && (
          <>
            {handwriting && (
              <div className="px-4 pt-3">
                <ToolRow
                  testId="text-handwriting" icon={Brush} label={t("text.addHandwriting")}
                  value={handwriting.hint && t("image.unavailable")} locked={!!handwriting.hint} hint={handwriting.hint}
                  onOpen={handwriting.onOpen}
                />
              </div>
            )}
            {layer?.type === "text" && <PresetStrip value={layer.preset} onPick={({ name, style }) => update(layer.id, { ...style, preset: name })} />}
            <LayerInspector layer={layer} {...inspector} />
          </>
        )}
        <SelectionSection t={t} align={align} opacity={opacity} />
      </div>
    </>
  );
}
