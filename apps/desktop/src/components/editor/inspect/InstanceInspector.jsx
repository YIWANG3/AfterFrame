// Properties' panel of the template's instance (docs/edit-document.md 8.3, U2): the templates,
// with what of the one that is on is changed and deleted, and the camera when it plays the
// photo back on one. Its props are the artboard's panel's of the same names
// (ArtboardInspector), so one set of them serves both; and `detachFrame`, to have what the
// template shows as layers of the user's own: { onDetach(), reason }, reason null where it can
// be, else why not (layerLabels.reasonLabel). None: no button.

import { useTranslation } from "react-i18next";
import { Unlink } from "lucide-react";
import MockupControls from "../components/MockupControls";
import TemplateSection from "../components/frame/TemplateSection";
import { reasonLabel } from "../layers/layerLabels";
import { Section } from "../text/controls";

export default function InstanceInspector({
  framePresets = [], frameThumbs, frameCellAspect, currentTemplate = null,
  onApplyPreset, onClearPreset, onSaveTemplate, onRenameTemplate, onDuplicateTemplate, onDeleteTemplate,
  changedElements = 0, removedElements = [], onRestoreAll, onRestoreRemoved,
  canvasMockup = null, mockupRotation = 0, mockupMissing = null, onCanvasMockup,
  detachFrame = null,
}) {
  const { t } = useTranslation("editor");
  const canDetach = detachFrame?.reason === null;
  // Greyed it still shows its title, which says why.
  const detach = detachFrame && (
    <button
      type="button"
      data-testid="instance-detach-all"
      disabled={!canDetach}
      title={reasonLabel(detachFrame.reason, t)}
      onClick={() => detachFrame.onDetach()}
      className={[
        "-my-1 -mr-2 inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] transition-colors",
        canDetach ? "text-muted hover:bg-hover hover:text-text" : "cursor-default text-muted2/50",
      ].join(" ")}
    >
      <Unlink className="h-3 w-3" />
      {t("layers.menu.detachFrame")}
    </button>
  );
  return (
    <>
      <Section label={t("frame.templates")} action={detach}>
        <TemplateSection
          templates={framePresets}
          thumbs={frameThumbs}
          cellAspect={frameCellAspect}
          current={currentTemplate}
          onApplyPreset={onApplyPreset}
          onClearPreset={onClearPreset}
          onSaveTemplate={onSaveTemplate}
          onRenameTemplate={onRenameTemplate}
          onDuplicateTemplate={onDuplicateTemplate}
          onDeleteTemplate={onDeleteTemplate}
          changed={changedElements}
          removed={removedElements}
          onRestoreAll={onRestoreAll}
          onRestoreRemoved={onRestoreRemoved}
        />
      </Section>
      {canvasMockup && (
        <Section label={t("border.mockup.title")}>
          <MockupControls mockup={canvasMockup} rotation={mockupRotation} missing={mockupMissing} onChange={onCanvasMockup} />
        </Section>
      )}
    </>
  );
}
