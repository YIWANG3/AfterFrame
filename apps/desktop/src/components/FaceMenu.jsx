import { useRef } from "react";
import { menuOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { Z } from "../ui";
import { createPortal } from "react-dom";

// A context menu at a point: people and faces, folder cards, sidebar rows.
export default function FaceMenu({ position, items, onClose, testId }) {
  const ref = useRef(null);
  useDismiss(ref, onClose);
  const left = Math.min(position.x, window.innerWidth - 228);
  const top = Math.min(position.y, window.innerHeight - items.length * 30 - 16);
  return createPortal(
    <div ref={ref} data-testid={testId} className="motion-popover fixed w-[220px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" style={{ left, top, transformOrigin: menuOrigin(position.x, position.y, left, top), zIndex: Z.popover }}>
      {items.map(({ key, icon: Icon, label, onClick, danger = false }) => (
        <button
          key={key}
          type="button"
          data-menu-item={key}
          onClick={() => { onClose(); onClick(); }}
          className={[
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] transition",
            danger ? "text-red-400 hover:bg-red-500/10" : "text-text hover:bg-hover",
          ].join(" ")}
        >
          <Icon className={`h-3.5 w-3.5 shrink-0 ${danger ? "text-red-400" : "text-muted2"}`} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
