// A frame template's cell, in a panel's strip of them and on the page of all of them: its
// picture, which puts it on, marked while it is on (aria-current: pressed again it is put on
// afresh, it is no toggle). One of the user's has its name under it, and a "⋯" to rename,
// duplicate or delete it, which asks first.

import { useTranslation } from "react-i18next";
import { Copy, Pencil, Trash2 } from "lucide-react";
import InlineEdit from "../../../InlineEdit";
import { confirm } from "../../../confirm";
import { isUserTemplate } from "../../frameUserTemplates";
import { builtinTemplateName } from "../../layers/layerLabels";
import MoreMenu from "./MoreMenu";

/**
 * @param {object} props
 *   template; thumb: its picture, or none yet; cellAspect: a cell's width over its height
 *   isOn: whether it is the one on
 *   isNamed: a built-in one has its name under it too, and all of them larger: the page's
 *     cells, which have the room
 *   onApply(template), onRename(template), onDuplicate(id, name), onDelete(id)
 */
export default function TemplateCell({ template, thumb, cellAspect, isOn = false, isNamed = false, onApply, onRename, onDuplicate, onDelete }) {
  const { t } = useTranslation("editor");
  const { id } = template;
  const isMine = isUserTemplate(template);
  const name = isMine ? template.name : builtinTemplateName(template, t);
  const remove = async () => {
    const ok = await confirm({
      title: t("border.deleteTitle", { name }), message: t("border.deleteMessage"),
      confirmLabel: t("border.delete"), cancelLabel: t("actions.cancel", { ns: "common" }), danger: true,
    });
    if (ok) onDelete?.(id);
  };
  return (
    <div className="relative" data-frame-template={id}>
      <button
        type="button" title={name}
        aria-current={isOn ? "true" : undefined}
        onClick={() => onApply?.(template)}
        style={{ aspectRatio: String(cellAspect || 0.8) }}
        // The picture fills the cell's box and is contained in it: a tall
        // template (9:16, a camera held upright) shows whole, not cut.
        className={[
          "relative block w-full shrink-0 overflow-hidden transition",
          isNamed ? "rounded-app bg-[var(--fill)] hover:bg-[var(--fill-2)]" : "hover:bg-hover",
          isOn ? "ring-1 ring-inset ring-[rgb(var(--accent-color))]" : "",
        ].join(" ")}
      >
        {thumb
          ? <img src={thumb} alt="" className="absolute inset-0 h-full w-full object-contain p-1" />
          // Still, not pulsing: 30-odd dots animated together kept a slow GPU drawing the
          // window every frame, and a save's readback waited behind it (PR #610, 2026-12-13).
          : <div className="absolute inset-0 m-auto h-3.5 w-3.5 rounded-full bg-hover" data-frame-thumb-pending="true" />}
      </button>
      {/* The "⋯" sits in the name's row: the picture's is the cell's one button of its own. */}
      {(isMine || isNamed) && (
        <div className={`flex items-center gap-0.5 pl-0.5 ${isNamed ? "mt-1 h-4" : ""}`}>
          <div className={`min-w-0 flex-1 truncate text-center text-muted2 ${isNamed ? "text-[11px]" : "text-[9.5px]"}`}>{name}</div>
          {isMine && (
            <MoreMenu
              title={t("border.more")}
              data={{ "data-frame-template-more": id }}
              items={[
                { key: "rename", icon: Pencil, label: t("border.rename"), onSelect: () => onRename?.(template) },
                { key: "duplicate", icon: Copy, label: t("border.duplicate"), onSelect: () => onDuplicate?.(id, t("border.copyName", { name })) },
                { key: "delete", icon: Trash2, label: t("border.delete"), onSelect: remove },
              ]}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The field a template's name is typed in, over the cells. */
export function TemplateNameField({ initial, onConfirm, onCancel }) {
  return (
    <div className="mb-1.5 rounded-md border border-border/70 bg-app text-[11px]" data-frame-template-name="true">
      <InlineEdit initial={initial} onConfirm={onConfirm} onCancel={onCancel} />
    </div>
  );
}
