// The one panel of all that is around the photo (docs/edit-document.md 8.6), which the rail's
// Frame and the frame's row in the layers open alike: the templates, what the frame says of the
// photo, the camera where a template plays the photo back on one, and how the photo lies in it.
// What is done to the frame as a whole is in the "⋯" by its name: kept as a template, put back
// as its template has it, made layers of the user's own.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookmarkPlus, MoreHorizontal, RotateCcw, Unlink } from "lucide-react";
import MockupControls from "../components/MockupControls";
import PanelFooter from "../components/PanelFooter";
import PanelHeader from "../components/PanelHeader";
import ArtboardSection from "../components/frame/ArtboardSection";
import FrameInfo from "../components/frame/FrameInfo";
import MoreMenu from "../components/frame/MoreMenu";
import TemplateSection from "../components/frame/TemplateSection";
import { reasonLabel } from "../layers/layerLabels";
import { Section } from "../text/controls";

/**
 * @param {object} props
 *   templates: { list, thumbs, cellAspect, current, onApply, onClear, onSave(name), onRename,
 *     onDuplicate, onDelete }, TemplateSection's
 *   info: FrameInfo's props
 *   isChanged: whether anything of the template that is on is changed or deleted; onRestoreAll()
 *   detach: { onDetach(), reason }, reason null where the template can be detached, else why not
 *     (layerLabels.reasonLabel); null with no template on
 *   camera: MockupControls' props, or null
 *   artboard: ArtboardSection's props
 *   onDone(button)
 */
export default function FramePanel({ templates, info, isChanged, onRestoreAll, detach = null, camera = null, artboard, onDone }) {
  const { t } = useTranslation("editor");
  const [isNaming, setNaming] = useState(false);
  const { onSave } = templates;
  const actions = [
    onSave && { key: "save", icon: BookmarkPlus, label: t("border.saveTemplate"), title: t("border.saveTemplateHint"), data: { "data-save-frame-template": "true" }, onSelect: () => setNaming(true) },
    isChanged && { key: "restore", icon: RotateCcw, label: t("instance.restoreAll"), data: { "data-testid": "instance-restore-all" }, onSelect: () => onRestoreAll() },
    detach && {
      key: "detach", icon: Unlink, label: t("layers.menu.detachFrame"), disabled: detach.reason !== null, title: reasonLabel(detach.reason, t),
      data: { "data-testid": "instance-detach-all" }, onSelect: () => detach.onDetach(),
    },
  ].filter(Boolean);
  return (
    <>
      <PanelHeader title={t("frame.title")}>
        {actions.length > 0 && (
          <MoreMenu
            title={t("border.more")}
            data={{ "data-testid": "frame-more" }}
            className="flex h-7 w-7 flex-none items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
            items={actions}
          >
            <MoreHorizontal className="h-4 w-4" />
          </MoreMenu>
        )}
      </PanelHeader>
      <div className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <TemplateSection
          templates={templates.list}
          thumbs={templates.thumbs}
          cellAspect={templates.cellAspect}
          current={templates.current}
          isNaming={isNaming}
          onNamed={(name) => {
            setNaming(false);
            if (name) void onSave(name);
          }}
          onApply={templates.onApply}
          onClear={templates.onClear}
          onRename={templates.onRename}
          onDuplicate={templates.onDuplicate}
          onDelete={templates.onDelete}
        />
        <Section label={t("frame.info")}><FrameInfo {...info} /></Section>
        {camera && <Section label={t("border.mockup.title")}><MockupControls {...camera} /></Section>}
        <Section label={t("frame.canvas")}><ArtboardSection {...artboard} /></Section>
      </div>
      <PanelFooter onReset={templates.onClear} onDone={onDone} />
    </>
  );
}
