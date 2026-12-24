// The page of every frame template, for one to be put on: the user's own first, where there
// are any, then the presets, two in a row and each with its name under it. Saving one and
// taking off the one that is on are the artboard's panel's (TemplateSection).

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isUserTemplate } from "../../frameUserTemplates";
import { Section } from "../../text/controls";
import TemplateCell, { TemplateNameField } from "./TemplateCell";

/**
 * @param {object} props
 *   templates: the user's and the built-in ones, in order; thumbs: their pictures, by id
 *   cellAspect: a cell's width over its height
 *   current: the id of the template that is on, or null: none is
 *   onApply(template), onRenameTemplate(id, name), onDuplicateTemplate(id, name),
 *     onDeleteTemplate(id)
 */
export default function FramesPage({
  templates = [], thumbs, cellAspect, current = null, onApply, onRenameTemplate, onDuplicateTemplate, onDeleteTemplate,
}) {
  const { t } = useTranslation("editor");
  // The template whose name is being typed, or null.
  const [renamed, setRenamed] = useState(null);
  const groups = [
    { key: "mine", label: t("frame.yours"), cells: templates.filter(isUserTemplate) },
    { key: "presets", label: t("border.presets"), cells: templates.filter((template) => !isUserTemplate(template)) },
  ].filter(({ cells }) => cells.length > 0);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {groups.map(({ key, label, cells }) => (
        <div key={key} data-frame-group={key}>
          <Section label={label}>
            {key === "mine" && renamed && (
              <TemplateNameField
                initial={renamed.name}
                onConfirm={(name) => {
                  setRenamed(null);
                  return onRenameTemplate?.(renamed.id, name);
                }}
                onCancel={() => setRenamed(null)}
              />
            )}
            <div className="grid grid-cols-2 gap-3">
              {cells.map((template) => (
                <TemplateCell
                  key={template.id}
                  template={template}
                  thumb={thumbs?.get(template.id)}
                  cellAspect={cellAspect}
                  isOn={template.id === current}
                  isNamed
                  onApply={onApply}
                  onRename={setRenamed}
                  onDuplicate={onDuplicateTemplate}
                  onDelete={onDeleteTemplate}
                />
              ))}
            </div>
          </Section>
        </div>
      ))}
    </div>
  );
}
