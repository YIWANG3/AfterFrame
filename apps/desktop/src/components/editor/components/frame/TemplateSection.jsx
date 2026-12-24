// The templates in the artboard's and the instance's panel: a compact strip (it scrolls
// sideways; the chevron expands it to a grid), the user's own first, in the cells of
// TemplateCell. "Save as template" keeps the current look as one; Clear, there only while a
// template is on, takes it off. Under the templates, while there is any, what of the one that
// is on was changed and deleted (docs/edit-document.md 7.4, U2): how many changed, the deleted
// ones to put back one by one, and Restore all. The changed ones are not listed: their rows
// have a dot.

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookmarkPlus, ChevronDown } from "lucide-react";
import { keyboardFocused } from "../../../../ui/layers";
import InlineEdit from "../../../InlineEdit";
import MoreMenu from "./MoreMenu";
import TemplateCell from "./TemplateCell";

/**
 * @param {object} props
 *   templates: the user's and the built-in ones, in order; thumbs: their pictures, by id
 *   cellAspect: a cell's width over its height
 *   current: the id of the template that is on, or null: none is
 *   changed: how many of its elements are changed; removed: those deleted, [{ key, label }]
 *     (frameCommands.deletedElementsOf)
 *   onRestoreAll(), onRestoreRemoved(key): each one step
 */
export default function TemplateSection({
  templates = [], thumbs, cellAspect, current = null, onApplyPreset, onClearPreset,
  onSaveTemplate, onRenameTemplate, onDuplicateTemplate, onDeleteTemplate,
  changed = 0, removed = [], onRestoreAll, onRestoreRemoved,
}) {
  const { t } = useTranslation("editor");
  // A name being typed: { id: null } saves the current look as a new template,
  // { id } renames that one.
  const [naming, setNaming] = useState(null);
  const [expanded, setExpanded] = useState(false);

  // Restore all, a deleted one put back, or Clear, from the keys: the button or the menu is
  // gone with what it did, and the focus goes on to what is left of the row, else to the
  // first template, not to the page (docs/focus-design.md, rule 1).
  const rootRef = useRef(null);
  const handOnRef = useRef(false);
  const handOn = (target) => { handOnRef.current = keyboardFocused(target); };
  useLayoutEffect(() => {
    if (!handOnRef.current) return;
    handOnRef.current = false;
    const root = rootRef.current;
    if (!root || root.contains(document.activeElement)) return;
    (root.querySelector("[data-testid='instance-removed']") ?? root.querySelector("[data-frame-template] > button"))?.focus();
  });

  // The strip opens at the template that is on, and goes to it when another is, or the
  // user's own have come in before it. By its own scrollLeft: scrollIntoView would scroll
  // the panel as well.
  const at = templates.findIndex(({ id }) => id === current);
  const showCurrent = useCallback((strip) => {
    const cell = strip?.children[at]?.getBoundingClientRect();
    if (!cell) return;
    const { left, right } = strip.getBoundingClientRect();
    if (cell.left < left) strip.scrollLeft += cell.left - left;
    else if (cell.right > right) strip.scrollLeft += cell.right - right;
  }, [at]);

  const cellOf = (template) => (
    <TemplateCell
      key={template.id}
      template={template}
      thumb={thumbs?.get?.(template.id)}
      cellAspect={cellAspect}
      isOn={template.id === current}
      onApply={onApplyPreset}
      onRename={({ id, name }) => setNaming({ id, name })}
      onDuplicate={onDuplicateTemplate}
      onDelete={onDeleteTemplate}
    />
  );

  return (
    <div ref={rootRef} data-frame-templates="true">
      <div className="mb-1.5 flex items-center justify-between text-[10px] text-muted2">
        <span>{t("border.presets")}</span>
        <div className="flex items-center gap-1">
          {onSaveTemplate && (
            <button
              type="button"
              data-save-frame-template="true"
              title={t("border.saveTemplateHint")}
              onClick={() => setNaming({ id: null, name: "" })}
              className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-muted2 hover:bg-hover hover:text-text"
            >
              <BookmarkPlus className="h-3 w-3" />
              {t("border.saveTemplate")}
            </button>
          )}
          {current !== null && (
            <button
              type="button"
              onClick={(event) => {
                handOn(event.currentTarget);
                onClearPreset?.();
              }}
              className="rounded px-1.5 py-0.5 text-[10px] text-muted2 hover:bg-hover hover:text-text"
            >
              {t("border.clear")}
            </button>
          )}
          <button
            type="button"
            title={expanded ? t("border.collapse") : t("border.expand")}
            onClick={() => setExpanded((v) => !v)}
            className="flex h-5 w-5 items-center justify-center rounded hover:bg-hover hover:text-text"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>
      {naming && (
        <div className="mb-1.5 rounded-md border border-border/70 bg-app text-[11px]" data-frame-template-name="true">
          <InlineEdit
            initial={naming.name}
            onConfirm={async (name) => {
              const target = naming;
              setNaming(null);
              if (target.id) await onRenameTemplate?.(target.id, name);
              else await onSaveTemplate?.(name);
            }}
            onCancel={() => setNaming(null)}
          />
        </div>
      )}
      {expanded ? (
        <div className="grid grid-cols-3 gap-1.5">
          {templates.map(cellOf)}
        </div>
      ) : (
        // Compact strip: scroll horizontally; scrollbar hidden (drag/wheel to scroll).
        <div ref={showCurrent} className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {templates.map((tpl) => (
            <div key={tpl.id} className="w-[30%] shrink-0">{cellOf(tpl)}</div>
          ))}
        </div>
      )}
      {(changed > 0 || removed.length > 0) && (
        <div className="mt-1.5 flex items-center gap-1 text-[10px] text-muted2">
          {changed > 0 && <span data-testid="instance-changed" className="px-1.5">{t("instance.changed", { count: changed })}</span>}
          {removed.length > 0 && (
            <MoreMenu
              title={t("instance.removed", { count: removed.length })}
              data={{ "data-testid": "instance-removed" }}
              className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-muted2 transition-colors hover:bg-hover hover:text-text"
              items={removed.map(({ key, label }) => ({
                key, label, data: { "data-instance-removed": key },
                onSelect: (event) => {
                  handOn(event.currentTarget);
                  onRestoreRemoved?.(key);
                },
              }))}
            >
              {t("instance.removed", { count: removed.length })}
              <ChevronDown className="h-3 w-3" />
            </MoreMenu>
          )}
          <button
            type="button"
            data-testid="instance-restore-all"
            onClick={(event) => {
              handOn(event.currentTarget);
              onRestoreAll?.();
            }}
            className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-muted2 hover:bg-hover hover:text-text"
          >
            {t("instance.restoreAll")}
          </button>
        </div>
      )}
    </div>
  );
}
