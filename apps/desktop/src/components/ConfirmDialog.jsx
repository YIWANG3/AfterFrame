import { AlertTriangle } from "lucide-react";
import { Button, Modal } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";

/* ─── ConfirmDialog ───────────────────────────────────────────
   App-styled, presentational confirm dialog. Usually driven via
   the global confirm() helper (see confirm.jsx) so any component
   can request a confirmation without prop drilling. Esc cancels;
   no button is auto-focused (a destructive default would be a
   foot-gun) so there's no stray focus ring.
   With `choices` ([{ id, label, danger }]) it asks which of several
   actions to take instead: one button each, stacked, then Cancel.
   With none in it there is only that: something is waited for. */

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
          <Icon className="h-4 w-4" />
        </div>
        <h2 className="max-w-full text-[13.5px] font-semibold text-text [overflow-wrap:anywhere]">{title}</h2>
        {message && <p className="mt-1.5 max-w-full text-[12.5px] leading-snug text-muted [overflow-wrap:anywhere]">{message}</p>}
        {detail && <p className="mt-1 text-[11.5px] leading-relaxed text-muted2">{detail}</p>}
      </div>
      {choices ? (
        <div className="mt-4 flex flex-col gap-2">
          {choices.map((choice) => (
            <Button
              key={choice.id}
              variant={choice.danger ? "destroy" : "secondary"}
              data-choice={choice.id}
              onClick={() => onChoose?.(choice.id)}
            >
              {choice.label}
            </Button>
          ))}
          <Button onClick={onCancel}>{cancelLabel}</Button>
        </div>
      ) : (
        <div className="mt-4 flex gap-2">
          <Button className="flex-1 whitespace-nowrap" onClick={onCancel}>{cancelLabel}</Button>
          <Button className="flex-1 whitespace-nowrap" variant={danger ? "destroy" : "primary"} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      )}
    </Modal>
  );
}
