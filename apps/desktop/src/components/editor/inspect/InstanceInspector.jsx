// Properties' panel of the template's instance (docs/edit-document.md 8.3, U2): the templates,
// with what of the one that is on is changed and deleted, and the camera when it plays the
// photo back on one. Its props are the artboard's panel's of the same names
// (ArtboardInspector), so one set of them serves both.

import { useTranslation } from "react-i18next";
import MockupControls from "../components/MockupControls";
import TemplateSection from "../components/frame/TemplateSection";
import { Section } from "../text/controls";

export default function InstanceInspector({
  framePresets = [], frameThumbs, frameCellAspect, currentTemplate = null,
  onApplyPreset, onClearPreset, onSaveTemplate, onRenameTemplate, onDuplicateTemplate, onDeleteTemplate,
  changedElements = 0, removedElements = [], onRestoreAll, onRestoreRemoved,
  canvasMockup = null, mockupRotation = 0, mockupMissing = null, onCanvasMockup,
}) {
  const { t } = useTranslation("editor");
  return (
    <>
      <Section label={t("frame.templates")}>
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
