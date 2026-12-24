// The page of every frame template, for one to be put on: the user's own first, where there
// are any, then the presets, two in a row and each with its name under it. Saving one and
// taking off the one that is on are the artboard's panel's (TemplateSection).

import { useState } from "react";
import { useTranslation } from "react-i18next";
import InlineEdit from "../../../InlineEdit";
import { isUserTemplate } from "../../frameUserTemplates";
import { Section } from "../../text/controls";
import TemplateCell from "./TemplateCell";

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
  // The id of the template whose name is being typed, or null. Typed in its own cell: the
  // user's own can be more than the page shows at once, and it stays where it is scrolled to.
  const [renamed, setRenamed] = useState(null);
  const fieldOf = ({ id, name }) => (
    <InlineEdit
      initial={name}
      onConfirm={(next) => {
        setRenamed(null);
        return onRenameTemplate?.(id, next);
      }}
      onCancel={() => setRenamed(null)}
    />
  );
  const groups = [
    { key: "mine", label: t("frame.yours"), cells: templates.filter(isUserTemplate) },
    { key: "presets", label: t("border.presets"), cells: templates.filter((template) => !isUserTemplate(template)) },
  ].filter(({ cells }) => cells.length > 0);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {groups.map(({ key, label, cells }) => (
        <div key={key} data-frame-group={key}>
          <Section label={label}>
            <div className="grid grid-cols-2 gap-3">
              {cells.map((template) => (
                <TemplateCell
                  key={template.id}
                  template={template}
                  thumb={thumbs?.get(template.id)}
                  cellAspect={cellAspect}
                  isOn={template.id === current}
                  isNamed
                  nameField={template.id === renamed ? fieldOf(template) : null}
                  onApply={onApply}
                  onRename={({ id }) => setRenamed(id)}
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
