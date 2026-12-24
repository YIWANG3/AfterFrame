import { useCallback, useEffect, useRef, useState } from "react";
import { Z } from "../ui";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";

// Shared toast infra. Rendered once at the App root, fed by `pushToast` returned
// from `useToasts`. Pass `pushToast` down to anywhere that wants to surface a
// transient message — saves, errors, background-job completions, etc.

let _seq = 0;

export function useToasts() {
  const [toasts, setToasts] = useState([]);

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  // A toast with a `key` replaces the one already up under that key, with a
  // fresh ttl: four saves in a row left four "Saved" cards stacked for 20 s,
  // tall enough to cover the editor's controls in the corner.
  const pushToast = useCallback((toast) => {
    const id = ++_seq;
    const ttl = toast.ttl ?? 20_000;
    setToasts((list) => [...(toast.key ? list.filter((t) => t.key !== toast.key) : list), { id, ...toast }]);
    if (ttl > 0) {
      setTimeout(() => {
        setToasts((list) => list.filter((t) => t.id !== id));
      }, ttl);
    }
    return id;
  }, []);

  // Those of these keys, whichever are up: what they are about is over.
  const dismissToasts = useCallback((keys) => {
    setToasts((list) => (list.some((t) => keys.includes(t.key)) ? list.filter((t) => !keys.includes(t.key)) : list));
  }, []);

  // A toast that stays (ttl 0) and says how far something got.
  const updateToast = useCallback((id, patch) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  return { toasts, pushToast, dismissToast, dismissToasts, updateToast };
}

// `inline` skips the fixed positioning so the stack can live inside a shared
// bottom-corner container (alongside the JobDock) without overlapping it.
export default function ToastStack({ toasts, onDismiss, inline = false }) {
  if (!toasts?.length) return null;
  return (
    <div
      className={["pointer-events-none flex flex-col-reverse gap-2", inline ? "max-w-full" : "fixed bottom-4 right-4"].join(" ")}
      style={inline ? undefined : { zIndex: Z.toast }}
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={() => onDismiss(t.id)} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onDismiss }) {
  const { t } = useTranslation("app");
  const [entered, setEntered] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // One shared surface for progress, actionable prompts and notifications.
  // Errors use title color, not a separate border/material.
  return (
    <div
      ref={ref}
      data-testid="toast-card"
      className={[
        "floating-status-card pointer-events-auto relative w-[340px] max-w-full overflow-hidden p-3 transition-all duration-200",
        entered ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      ].join(" ")}
    >
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {toast.title && (
            <div className={`text-[12px] font-medium ${toast.tone === "error" ? "text-error" : "text-text"}`}>{toast.title}</div>
          )}
          {toast.message && (
            // Up to three lines: a message is often the one sentence that says
            // what happened or what to do, cut off mid-way on a single line.
            <div className="mt-0.5 line-clamp-3 break-words text-[11px] text-muted" title={toast.message}>
              {toast.message}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text"
          aria-label={t("dismiss")}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {toast.actions?.length ? (
        <div className="mt-2 flex gap-2">
          {toast.actions.map((action, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                action.onClick?.();
                if (action.dismissOnClick !== false) onDismiss();
              }}
              className={[
                "rounded-md px-2.5 py-1 text-[11px] transition-colors",
                action.primary
                  ? "bg-[rgb(var(--accent-color))] text-accentInk hover:opacity-90"
                  : "border border-border/60 bg-app text-text hover:border-border hover:bg-hover",
              ].join(" ")}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
