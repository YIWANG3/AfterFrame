// The templates in the frame's panel: one row that scrolls sideways, the first cell none, then
// the user's own, then the built-in ones, so that what is under it stays in sight. All opens the
// same cells in rows, in place. A cell has its name under it; one of the user's a "⋯" to rename,
// duplicate or delete it. Saving the look as a template is the panel's menu's, and its name is
// typed here.

import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";
import InlineEdit from "../../../InlineEdit";
import { isUserTemplate } from "../../frameUserTemplates";
import { Section } from "../../text/controls";
import { showCell } from "../showCell";
import TemplateCell from "./TemplateCell";

// One of each kind, which come first of the built-in ones: the row has two or three in sight.
const PICKS = ["border-stack", "bar-dark", "blur-card", "camera-screen", "overlay-exif"];
const rankOf = (template) => {
  if (isUserTemplate(template)) return -1;
  const at = PICKS.indexOf(template.id);
  return at < 0 ? PICKS.length : at;
};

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

  const cellOf = (template) => (
    <TemplateCell
      key={template.id}
      template={template}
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
  const list = [...templates].sort((a, b) => rankOf(a) - rankOf(b));
  // The one that is on is in sight, also one picked while all of them were.
  const at = 1 + list.findIndex(({ id }) => id === current);
  const showCurrent = useCallback((strip) => showCell(strip, at), [at]);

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
        {isExpanded ? (
          <div className="grid grid-cols-3 gap-x-1.5 gap-y-1">
            {none}
            {list.map(cellOf)}
          </div>
        ) : (
          // To the panel's edge: the cell cut there says that there are more.
          <div ref={showCurrent} data-frame-strip="true" className="-mr-4 flex gap-1.5 overflow-x-auto pr-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:w-[76px] [&>*]:flex-none">
            {none}
            {list.map(cellOf)}
          </div>
        )}
      </div>
    </Section>
  );
}
