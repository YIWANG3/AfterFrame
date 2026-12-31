import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Download, Trash2 } from "lucide-react";
import { Button, ProgressBar } from "../../ui";
import { formatDownload } from "../../utils/format";
import { IconActionButton, SecondaryButton } from "./SettingsPrimitives";

// The name opens the technical details. Keep the main action next to it,
// outside the disclosure so it is always reachable, including by keyboard.
// `bar`: a progress bar, in view whether or not the details are. It lies in the
// row's own padding, so nothing moves when it comes and goes.
export function ModelItem({ id, icon: Icon, title, hint, action, bar, children }) {
  const [open, setOpen] = useState(false);
  const Header = children ? "button" : "div";
  return (
    <div data-testid={id} className="border-b border-border/50 last:border-b-0">
      <div className="relative flex items-center justify-between gap-3 py-3">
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
        <div className="absolute bottom-0.5 left-11 right-0">{bar}</div>
      </div>
      {children && <div hidden={!open} className="pb-2 pl-11">{children}</div>}
    </div>
  );
}

export function ModelSource({ custom = false, system = false }) {
  const { t } = useTranslation("settings");
  return <span className="text-[11px] text-muted">{t(custom ? "models.custom" : system ? "models.system" : "people.builtIn")}</span>;
}

// A model that is downloaded: { name, bytes, progress, begun, present, failed }.
// `progress` is null while nothing is coming in; `begun` is how much there is
// of one that stopped (both 0 to 1). One that goes on has what is there read
// again first, and its `progress` starts at 0 for that.
const share = ({ progress, begun = 0 }) => Math.max(progress ?? 0, begun);
const coming = ({ progress }) => progress != null;

// "SigLIP 2 · 662 MB / 1.54 GB"
export function DownloadHint({ download }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  const partly = coming(download) || share(download) > 0;
  return (
    <span className="tabular-nums">
      {download.failed ? <span role="alert" className="text-error">{t("interrupted")}</span> : download.name}
      {" · " + formatDownload(download.bytes, partly ? share(download) : null)}
    </span>
  );
}

export function DownloadBar({ download }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  if (download.present || !(coming(download) || download.begun > 0)) return null;
  return <ProgressBar value={share(download)} still={!coming(download)} label={t("download")} />;
}

export function TransferButton({ download, disabled, onAction }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  if (coming(download)) {
    return (
      <>
        <span className="text-[11px] tabular-nums text-muted">{Math.floor(share(download) * 100)}%</span>
        <SecondaryButton onClick={() => onAction("cancel")}>{t("cancel")}</SecondaryButton>
      </>
    );
  }
  if (download.present) return <SecondaryButton icon={Trash2} disabled={disabled} onClick={() => onAction("remove")}>{t("remove")}</SecondaryButton>;
  const begun = download.begun > 0;
  return (
    <>
      {begun && (
        <IconActionButton title={t("discard")} disabled={disabled} onClick={() => onAction("discard")}><Trash2 /></IconActionButton>
      )}
      <SecondaryButton icon={Download} disabled={disabled} onClick={() => onAction("download")}>
        {t(begun ? "resume" : download.failed ? "retry" : "download")}
      </SecondaryButton>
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
