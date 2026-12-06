// The Frame panel's templates: a compact strip (it scrolls sideways; the chevron expands it
// to a grid), the user's own first, named. Click one to put it on; the one that is on is
// marked (aria-current: clicking it again puts it on afresh, it is no toggle). A template
// of mine has a "⋯" under it to rename, duplicate or delete it. "Save as template" keeps
// the current look as one; Clear, there only while a template is on, takes it off.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookmarkPlus, ChevronDown, Copy, Pencil, Trash2 } from "lucide-react";
import { isUserTemplate } from "../../frameUserTemplates";
import { builtinTemplateName } from "../../layers/layerLabels";
import InlineEdit from "../../../InlineEdit";
import { confirm } from "../../../confirm";
import MoreMenu from "./MoreMenu";

/**
 * @param {object} props
 *   templates: the user's and the built-in ones, in order; thumbs: their pictures, by id
 *   cellAspect: a cell's width over its height
 *   current: the id of the template that is on, or null: none is
 */
export default function TemplateSection({
  templates = [], thumbs, cellAspect, current = null, onApplyPreset, onClearPreset,
  onSaveTemplate, onRenameTemplate, onDuplicateTemplate, onDeleteTemplate,
}) {
  const { t } = useTranslation("editor");
  // A name being typed: { id: null } saves the current look as a new template,
  // { id } renames that one.
  const [naming, setNaming] = useState(null);
  const [expanded, setExpanded] = useState(false);

  const remove = async (tpl) => {
    const ok = await confirm({
      title: t("border.deleteTitle", { name: tpl.name }), message: t("border.deleteMessage"),
      confirmLabel: t("border.delete"), cancelLabel: t("actions.cancel", { ns: "common" }), danger: true,
    });
    if (ok) onDeleteTemplate?.(tpl.id);
  };

  const Thumb = (tpl) => {
    const thumb = thumbs?.get?.(tpl.id);
    const mine = isUserTemplate(tpl);
    const on = tpl.id === current;
    return (
      <div key={tpl.id} className="relative" data-frame-template={tpl.id}>
        <button
          type="button" title={mine ? tpl.name : builtinTemplateName(tpl, t)}
          aria-current={on ? "true" : undefined}
          onClick={() => onApplyPreset?.(tpl)}
          style={{ aspectRatio: String(cellAspect || 0.8) }}
          // The picture fills the cell's box and is contained in it: a tall
          // template (9:16, a camera held upright) shows whole, not cut.
          className={`relative block w-full shrink-0 overflow-hidden transition hover:bg-hover ${on ? "ring-1 ring-inset ring-[rgb(var(--accent-color))]" : ""}`}
        >
          {thumb
            ? <img src={thumb} alt="" className="absolute inset-0 h-full w-full object-contain p-1" />
            : <div className="absolute inset-0 m-auto h-3.5 w-3.5 animate-pulse rounded-full bg-hover" />}
        </button>
        {/* The "⋯" sits in the name's row: the picture's is the cell's one button of its own. */}
        {mine && (
          <div className="flex items-center gap-0.5 pl-0.5">
            <div className="min-w-0 flex-1 truncate text-center text-[9.5px] text-muted2">{tpl.name}</div>
            <MoreMenu
              title={t("border.more")}
              data={{ "data-frame-template-more": tpl.id }}
              items={[
                { key: "rename", icon: Pencil, label: t("border.rename"), onSelect: () => setNaming({ id: tpl.id, name: tpl.name }) },
                { key: "duplicate", icon: Copy, label: t("border.duplicate"), onSelect: () => onDuplicateTemplate?.(tpl.id, t("border.copyName", { name: tpl.name })) },
                { key: "delete", icon: Trash2, label: t("border.delete"), onSelect: () => remove(tpl) },
              ]}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div data-frame-templates="true">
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
              onClick={() => onClearPreset?.()}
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
          {templates.map(Thumb)}
        </div>
      ) : (
        // Compact strip: scroll horizontally; scrollbar hidden (drag/wheel to scroll).
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {templates.map((tpl) => (
            <div key={tpl.id} className="w-[30%] shrink-0">{Thumb(tpl)}</div>
          ))}
        </div>
      )}
    </div>
  );
}
