// The templates in the frame's panel: six cells, the first of them none, then the user's own and
// one of each kind; All opens every one in place, the user's own first, then by kind. A cell has
// its name under it; one of the user's a "⋯" to rename, duplicate or delete it. Saving the look
// as a template is the panel's menu's, and its name is typed here.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";
import InlineEdit from "../../../InlineEdit";
import { isUserTemplate } from "../../frameUserTemplates";
import { builtinTemplateName } from "../../layers/layerLabels";
import { Section } from "../../text/controls";
import TemplateCell from "./TemplateCell";

// One of each kind, for the closed list, in order.
const PICKS = ["border-stack", "bar-dark", "blur-card", "camera-screen", "overlay-exif"];
const CLOSED_CELLS = 5; // beside None
const MINE_FIRST = 2;
// The kinds (a template's `family`) as All lists them; one that is new to it comes last.
const FAMILIES = ["margin", "bar", "photo-bg", "mockup", "overlay", "dual", "vertical", "editorial"];

/** Which templates the closed list has: the one that is on wherever it is, the user's own
 *  newest, then one of each kind. */
export function closedList(templates, current) {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const wanted = [...templates.filter(isUserTemplate).slice(0, MINE_FIRST), ...PICKS.map((id) => byId.get(id)), ...templates].filter(Boolean);
  const list = [...new Set(wanted)].slice(0, CLOSED_CELLS);
  const on = byId.get(current);
  return on && !list.includes(on) ? [on, ...list.slice(0, CLOSED_CELLS - 1)] : list;
}

/** All of them by kind: [{ key, templates }], the user's own first. */
export function familiesOf(templates) {
  const groups = new Map([["mine", []], ...FAMILIES.map((key) => [key, []])]);
  for (const template of templates) {
    const key = isUserTemplate(template) ? "mine" : template.family ?? "other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(template);
  }
  return [...groups].filter(([, list]) => list.length > 0).map(([key, list]) => ({ key, templates: list }));
}

/**
 * @param {object} props
 *   templates: the user's and the built-in ones, in order; thumbs: their pictures, by id
 *   cellAspect: a cell's width over its height
 *   current: the id of the template that is on, or null: none is
 *   isNaming, onNamed(name | null): a name being typed for the look to be saved under, and what
 *     came of it
 *   onApply(template), onClear(), onRename(id, name), onDuplicate(id, name), onDelete(id)
 */
export default function TemplateSection({
  templates = [], thumbs, cellAspect, current = null, isNaming = false, onNamed,
  onApply, onClear, onRename, onDuplicate, onDelete,
}) {
  const { t } = useTranslation("editor");
  const [isExpanded, setExpanded] = useState(false);
  // The id of the user's template whose name is being typed, in its own cell.
  const [renamed, setRenamed] = useState(null);

  // In a group whose name its own begins with, a template is called by the rest: in a cell this
  // narrow the first words were all there was of each.
  const shortName = (template, family) => {
    if (isUserTemplate(template)) return template.name;
    const name = builtinTemplateName(template, t);
    const prefix = family ? `${t(`frame.families.${family}`, { defaultValue: "" })} · ` : null;
    return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
  };
  const cellOf = (template, family = null) => (
    <TemplateCell
      key={template.id}
      template={template}
      label={shortName(template, family)}
      thumb={thumbs?.get?.(template.id)}
      cellAspect={cellAspect}
      isOn={template.id === current}
      nameField={template.id !== renamed ? null : (
        <InlineEdit
          initial={template.name}
          onConfirm={(name) => {
            setRenamed(null);
            return onRename?.(template.id, name);
          }}
          onCancel={() => setRenamed(null)}
        />
      )}
      onApply={onApply}
      onRename={({ id }) => setRenamed(id)}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
    />
  );
  const none = (
    <div className="relative" data-frame-none="true">
      <button
        type="button"
        aria-pressed={current === null}
        onClick={onClear}
        style={{ aspectRatio: String(cellAspect || 0.8) }}
        className={[
          "flex w-full items-center justify-center rounded-app bg-[var(--fill)] text-muted2 transition hover:bg-[var(--fill-2)]",
          current === null ? "ring-1 ring-inset ring-[rgb(var(--accent-color))]" : "",
        ].join(" ")}
      >
        <Ban className="h-4 w-4" strokeWidth={1.5} />
        <span className="sr-only">{t("frame.none")}</span>
      </button>
      <div aria-hidden="true" className="mt-0.5 h-4 truncate text-center text-[10px] leading-4 text-muted2">{t("frame.none")}</div>
    </div>
  );
  const grid = "grid grid-cols-3 gap-x-1.5 gap-y-1";

  return (
    <Section
      label={t("frame.templates")}
      action={(
        <button
          type="button"
          data-testid="frame-all-templates"
          aria-expanded={isExpanded}
          onClick={() => setExpanded((was) => !was)}
          className="-my-1 -mr-1.5 rounded px-1.5 py-1 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text"
        >
          {t(isExpanded ? "border.collapse" : "frame.all")}
        </button>
      )}
    >
      <div data-frame-templates="true">
        {isNaming && (
          <div className="mb-2 rounded-md border border-border/70 bg-app text-[11px]" data-frame-template-name="true">
            <InlineEdit initial="" placeholder={t("frame.templateName")} onConfirm={onNamed} onCancel={() => onNamed(null)} />
          </div>
        )}
        {!isExpanded ? (
          <div className={grid}>
            {none}
            {closedList(templates, current).map((template) => cellOf(template))}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className={grid}>{none}</div>
            {familiesOf(templates).map(({ key, templates: list }) => (
              <div key={key} data-frame-group={key}>
                <div className="mb-1 text-[10px] text-muted2">{t(key === "mine" ? "frame.yours" : `frame.families.${key}`, { defaultValue: key })}</div>
                <div className={grid}>{list.map((template) => cellOf(template, key))}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}
