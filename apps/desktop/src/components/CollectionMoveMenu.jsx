// "Move to…": every collection the chosen ones may go into, indented by
// depth, with the top level first. A collection cannot go into itself or
// under itself. The sidebar's and the manager page's menus both open it.

import { useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Album, CornerDownRight } from "lucide-react";
import { Z } from "../ui";
import { menuOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { canDropInto, flattenForPicker } from "./folderTree";

export default function CollectionMoveMenu({ position, collections, sourceIds, onPick, onClose, testId = "folders-move-menu" }) {
  const { t, i18n } = useTranslation("nav");
  const ref = useRef(null);
  useDismiss(ref, onClose);
  const options = flattenForPicker(collections, { locale: i18n.language })
    .filter(({ folder }) => sourceIds.every((id) => canDropInto(collections, id, folder.collection_id)));
  const left = Math.min(position.x, window.innerWidth - 248);
  const top = Math.min(position.y, window.innerHeight - 320);
  const row = (key, depth, icon, label, onClick, target) => (
    <button
      key={key}
      type="button"
      data-move-target={target}
      className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-[11.5px] text-text transition hover:bg-hover"
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      onClick={() => { onClose(); onClick(); }}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
  return createPortal(
    <div ref={ref} data-testid={testId} className="motion-popover fixed w-[240px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" style={{ left, top, transformOrigin: menuOrigin(position.x, position.y, left, top), zIndex: Z.popover }}>
      <div className="popover-scroll max-h-[300px] overflow-y-auto">
        {row("root", 0, <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted2" />, t("folders.topLevel"), () => onPick(null), "root")}
        {options.map(({ folder, depth }) => row(
          folder.collection_id, depth, <Album className="h-3.5 w-3.5 shrink-0 text-muted2" />, folder.name, () => onPick(folder.collection_id), folder.collection_id,
        ))}
      </div>
    </div>,
    document.body,
  );
}
