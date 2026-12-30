import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Download, Trash2 } from "lucide-react";
import { Button } from "../../ui";
import { SecondaryButton } from "./SettingsPrimitives";

// The name opens the technical details. Keep the main action next to it,
// outside the disclosure so it is always reachable, including by keyboard.
// `below`: a progress bar, in view whether or not the details are.
export function ModelItem({ id, icon: Icon, title, hint, action, below, children }) {
  const [open, setOpen] = useState(false);
  const Header = children ? "button" : "div";
  return (
    <div data-testid={id} className="border-b border-border/50 last:border-b-0">
      <div className="flex items-center justify-between gap-3 py-3">
        <Header
          {...(children ? { type: "button", "aria-expanded": open, onClick: () => setOpen(!open) } : {})}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--fill-2)] text-muted">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1 text-xs font-medium text-text">
              {title}
              {children && <ChevronRight aria-hidden="true" className={"h-3 w-3 text-muted2 " + (open ? "rotate-90" : "")} />}
            </span>
            <span className="mt-0.5 block break-words text-[11px] leading-snug text-muted2">{hint}</span>
          </span>
        </Header>
        {action && <div className="settings-actions flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {below}
      {children && <div hidden={!open} className="pb-2 pl-11">{children}</div>}
    </div>
  );
}

export function ModelSource({ custom = false, system = false }) {
  const { t } = useTranslation("settings");
  return <span className="text-[11px] text-muted">{t(custom ? "models.custom" : system ? "models.system" : "people.builtIn")}</span>;
}

// `begun`: how much of a download that was stopped is there (0 to 1).
export function TransferButton({ progress, present, begun = 0, disabled, onAction }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  if (progress != null) {
    return (
      <>
        <progress className="h-1.5 w-20 accent-current" max={1} value={progress} aria-label={t("download")} />
        <span className="text-xs tabular-nums text-muted">{Math.floor(progress * 100)}%</span>
        <SecondaryButton onClick={() => onAction("cancel")}>{t("cancel")}</SecondaryButton>
      </>
    );
  }
  if (present) return <SecondaryButton icon={Trash2} disabled={disabled} onClick={() => onAction("remove")}>{t("remove")}</SecondaryButton>;
  return (
    <>
      <SecondaryButton icon={Download} disabled={disabled} onClick={() => onAction("download")}>
        {begun > 0 ? t("resume", { percent: Math.floor(begun * 100) }) : t("download")}
      </SecondaryButton>
      {begun > 0 && (
        <button type="button" data-testid="discard-download" aria-label={t("discard")} title={t("discard")} disabled={disabled} onClick={() => onAction("discard")}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted2 hover:text-text disabled:opacity-50">
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </>
  );
}

export function ConfirmAction({ message, disabled, onCancel, onConfirm }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  return (
    <div className="flex flex-wrap items-center gap-2 py-2 text-xs text-text">
      <span className="min-w-40 flex-1">{message}</span>
      <SecondaryButton onClick={onCancel}>{t("cancel")}</SecondaryButton>
      <Button variant="secondary" size="sm" className="disabled:opacity-50" disabled={disabled} onClick={onConfirm}>{t("confirm")}</Button>
    </div>
  );
}
