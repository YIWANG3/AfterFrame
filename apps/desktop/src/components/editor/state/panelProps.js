// What each panel of Properties is given (inspect/InspectPanel.jsx): of the document there is,
// and the commands its controls make.

import { hasPad } from "../imageMath";
import { orientationOf } from "../doc/artboardCommands";
import { boardOf, photoOf, setOcclusion } from "../doc/commands";
import { componentOf, frameOf, whyFrameStays } from "../doc/frameCommands";
import { frameInfoOf, withKinds } from "../doc/frameInfo";
import { placeIn } from "../doc/nodeTree";
import { mockupRotation } from "../render/mockupLayout";
import { keyOfElement } from "./useInstanceEdits";

/**
 * How the photo lies on the artboard (components/frame/ArtboardSection.jsx): the artboard's panel, and a
 * part of the frame's.
 * @param {object} options
 *   doc, layout; commands: useBoardCommands'
 *   palette: the photo's colours, settled (useSettledPalette); paletteNow(): as they are now
 */
export function artboardPropsOf({ doc, layout, commands, palette, paletteNow }) {
  const { size, fill } = boardOf(doc);
  return {
    size,
    onPad: commands.onPad,
    onPadCommit: commands.onPadCommit,
    onAspect: commands.onAspect,
    fill,
    onFill: commands.onFill,
    onFillCommit: commands.onFillCommit,
    palette,
    paletteNow,
    // Which of the ratios the artboard is; none where it does not hug the photo.
    orientation: size.mode === "hug" && layout?.photo ? orientationOf(doc, layout) : null,
  };
}

/** The photo's corners, shadow and border (inspect/PhotoStyleSection.jsx). */
export const photoPropsOf = ({ doc, layout, onStyle, onStyleCommit }) => ({
  style: photoOf(doc).style, onStyle, onStyleCommit, hasMargin: hasPad(layout.pad),
});

/**
 * The frame's panel (inspect/FramePanel.jsx): all that is around the photo.
 * @param {object} options
 *   doc, layout
 *   tool: useFrameTool's; commands: useFrameCommands'; placement: useFramePlacement's;
 *   instance: useInstanceEdits'; layers: useLayerCommands'; fields: useLayerFields';
 *   logoColor: useLogoColor's
 *   camera, mockupAsset: the camera the photo plays back on, as laid out, and its picture's
 *     entry, or null; photoSize: { width, height }, the photo's as it is seen, or null
 *   isReady: the photo's picture is there; setSelectedIds: the editor's
 *   artboard: artboardPropsOf's; onDone(button); t
 */
export function framePropsOf({
  doc, layout, tool, commands, placement, instance, layers, fields, logoColor, camera, mockupAsset, photoSize, isReady, setSelectedIds, artboard, onDone, t,
}) {
  return {
    templates: {
      list: tool.templates,
      thumbs: tool.thumbs,
      current: componentOf(doc)?.id ?? null,
      onApply: commands.applyFramePreset,
      onClear: commands.clearFramePreset,
      onSave: placement.saveFrameTemplate,
      onRename: (id, name) => tool.renameTemplate(id, name),
      onDuplicate: (id, name) => tool.duplicateTemplate(id, name),
      onDelete: (id) => tool.deleteTemplate(id),
    },
    info: {
      rows: frameInfoOf(doc, layout),
      removed: withKinds(doc, instance.removed),
      onText: (id, text) => fields.onPatchCoalesced(id, { text }, `${id}|text`),
      onOpen: (id) => setSelectedIds(new Set([id])),
      onRemove: (id) => layers.deleteRows([id]),
      changedOf: (id) => !!instance.elementOf(id)?.changed.includes("words"),
      onRestoreWords: (id) => instance.restoreField(keyOfElement(id), "words"),
      onRestoreRemoved: instance.restore,
      onAddInfo: (key, bind) => placement.addFrameText({
        text: tool.resolveSource(bind), bind, secondary: key === "lens_model" || key === "exif",
      }),
      onAddText: () => placement.addFrameText({ text: t("frame.newText") }),
      cameraLogo: tool.cameraLogo,
      markOf: ({ logoRef }) => tool.cameraMarkOf(logoRef),
      onPlaceCameraLogo: (mark, at) => placement.placeCameraLogo(mark, at),
      onChooseCameraLogo: (logo, scope) => placement.chooseCameraLogo(logo, scope),
      colorOf: logoColor.colorOf,
      onColor: logoColor.choose,
      onPlaceLogo: (logo) => placement.placePersonalLogo(logo),
      isReady,
    },
    isChanged: instance.changed > 0 || instance.removed.length > 0,
    onRestoreAll: instance.restoreAll,
    detach: frameOf(doc) && { onDetach: layers.treeEdits.detachFrame, reason: whyFrameStays(doc, layout) },
    camera: mockupAsset ? {
      mockup: camera,
      rotation: photoSize ? mockupRotation(mockupAsset, camera, photoSize.width, photoSize.height) : 0,
      missing: tool.mockupMissing,
      onChange: commands.changeMockup,
    } : null,
    artboard,
    onDone,
  };
}

/**
 * A layer's inspector (text/LayerInspector.jsx).
 * @param {object} options
 *   fields: useLayerFields'; logoColor: useLogoColor's; instance: useInstanceEdits'
 *   depth: depthPropsOf's, or null: the layer goes behind nothing in the photo
 */
export const inspectorPropsOf = ({ fields, logoColor, instance, depth }) => ({
  onPatchCoalesced: fields.onPatchCoalesced,
  logoColor: { colorOf: logoColor.colorOf, onColor: logoColor.choose },
  depth,
  elementOf: instance.elementOf,
  onRestoreElement: (id) => instance.restore(keyOfElement(id)),
  onRestoreField: (id, group) => instance.restoreField(keyOfElement(id), group),
  onDetachElement: (id) => instance.detach(keyOfElement(id)),
});

/**
 * Where a layer on the photo is in its depth (text/DepthSection.jsx; doc/commands.setOcclusion):
 * a drag of a slider is one step, which its release ends.
 * @param {object} options
 *   scene: useSceneDepth's; model: which makes it (useDepthModel); isDue: an edit that is
 *     opened again lacks it; canCompute: there is a picture to make it of
 *   feather, setFeather, commandCoalesced, onCommit: useEditDocument's depthFeather,
 *     setDepthFeather, commandCoalesced and flushLayerCommit
 */
export const depthPropsOf = ({ scene, model, isDue, canCompute, feather, setFeather, commandCoalesced, onCommit }) => ({
  onDepthPosition: (id, z) => commandCoalesced(`${id}|depth`, (doc) => (
    placeIn(doc, id)?.side === "photo" ? setOcclusion(doc, id, z) : doc
  )),
  onDepthCommit: onCommit,
  hasSceneDepth: !!scene.field,
  depthDue: isDue,
  depthGenerating: scene.generating,
  depthError: scene.error,
  onComputeDepth: canCompute ? scene.compute : null,
  onClearDepth: scene.clear,
  depthFeather: feather,
  onDepthFeatherChange: setFeather,
  onDepthFeatherCommit: onCommit,
  depthMapVisible: scene.mapVisible,
  onToggleDepthMap: scene.setMapVisible,
  depthModel: model,
});
