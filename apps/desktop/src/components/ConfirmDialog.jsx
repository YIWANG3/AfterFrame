import { AlertTriangle } from "lucide-react";
import { Modal } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";

/* ─── ConfirmDialog ───────────────────────────────────────────
   App-styled, presentational confirm dialog. Usually driven via
   the global confirm() helper (see confirm.jsx) so any component
   can request a confirmation without prop drilling. Esc cancels;
   no button is auto-focused (a destructive default would be a
   foot-gun) so there's no stray focus ring.
   With `choices` ([{ id, label, danger }]) it asks which of several
   actions to take instead: one button each, stacked, then Cancel. */

export default function ConfirmDialog({
  open,
  title,
  message,
  detail,
  icon: Icon = AlertTriangle,
  confirmLabel = "OK",
  cancelLabel = "Cancel",
  danger = false,
  choices = null,
  onConfirm,
  onChoose,
  onCancel,
}) {
  if (!open) return null;

  // A modal layer (ui/layers.js): Escape cancels this and nothing under it
  // (the editor, the lightbox, Settings).
  return (
    <Modal
      {...{ [TOP_LAYER_ATTR]: "true" }}
      z="confirm"
      backdrop="app"
      portal
      onClose={onCancel}
      size="w-[320px] max-w-[90vw]"
      className="p-5"
    >
      <div className="flex flex-col items-center text-center">
        <div className={`mb-3 flex h-9 w-9 items-center justify-center rounded-full ${danger ? "bg-red-500/15 text-red-400" : "bg-accent/15 text-accent"}`}>
          <Icon className="h-[18px] w-[18px]" />
        </div>
        <h2 className="max-w-full text-[13.5px] font-semibold text-text [overflow-wrap:anywhere]">{title}</h2>
        {message && <p className="mt-1.5 max-w-full text-[12.5px] leading-snug text-muted [overflow-wrap:anywhere]">{message}</p>}
        {detail && <p className="mt-1 text-[11.5px] leading-relaxed text-muted2">{detail}</p>}
      </div>
      {choices?.length ? (
        <div className="mt-4 flex flex-col gap-2">
          {choices.map((choice) => (
            <button
              key={choice.id}
              type="button"
              data-choice={choice.id}
              onClick={() => onChoose?.(choice.id)}
              className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors ${choice.danger ? "bg-red-600 text-white hover:bg-red-500" : "border border-border bg-transparent text-text hover:bg-hover"}`}
            >
              {choice.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-muted transition-colors hover:bg-hover hover:text-text"
          >
            {cancelLabel}
          </button>
        </div>
      ) : <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-lg border border-border bg-transparent px-3 py-1.5 text-[12.5px] font-medium text-text transition-colors hover:bg-hover"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`flex-1 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors ${danger ? "bg-red-600 text-white hover:bg-red-500" : "bg-accent text-accentInk hover:bg-accent/90"}`}
        >
          {confirmLabel}
        </button>
      </div>}
    </Modal>
  );
}
