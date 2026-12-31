import { useTranslation } from "react-i18next";
import { Download, Trash2 } from "lucide-react";
import { Button, ProgressBar, cx } from "../../ui";
import { formatDownload } from "../../utils/format";
import { IconActionButton, Toggle } from "./SettingsPrimitives";

// Settings ▸ Photo Analysis: every feature is this row. Its name and how far it
// is, what it is for, then what there is to do with its own model and results
// (`files`), all in view; its one main action and its switch at the end.
// `bar`: a progress bar. It lies in the row's own padding, so nothing moves
// when it comes and goes. `children`: a question or an error under the row.
export default function AnalysisRow({ id, icon: Icon, feature, status, action, bar, files, children }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  return (
    <div data-testid={id} className="border-b border-border/50 last:border-b-0">
      <div className="relative flex items-start gap-3 py-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--fill-2)] text-muted">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 leading-4">
            <span className="text-xs font-medium leading-4 text-text">{t(feature + ".name")}</span>
            {status}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-muted2">{t(feature + ".use")}</div>
          {files}
        </div>
        <div className="flex min-h-8 shrink-0 items-center gap-2">{action}</div>
        <div className="absolute bottom-0.5 left-11 right-0">{bar}</div>
      </div>
      <div className="space-y-2 pb-3 pl-11 text-[11px] text-muted empty:hidden">{children}</div>
    </div>
  );
}

export function Status({ failed = false, children, ...rest }) {
  return <span {...rest} className={cx("text-[11px] leading-4 tabular-nums", failed ? "text-error" : "text-muted")}>{children}</span>;
}

// The page's buttons: the row's main one, and the `small` ones under it.
export function RowButton({ icon: Icon, small = false, className, children, ...rest }) {
  return (
    <Button variant="soft" size={small ? "xs" : "sm"} pill className={cx("gap-1.5 disabled:cursor-not-allowed disabled:opacity-50", small && "!px-2.5", className)} {...rest}>
      {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
      {children}
    </Button>
  );
}

// The switch at the end of a row, with the word for what it switches.
export function RowSwitch({ feature, word, ...rest }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  return (
    <span className="flex items-center gap-2 text-[11px] text-muted2">
      {t(word)}
      <Toggle label={t(feature + ".name") + ": " + t(word)} {...rest} />
    </span>
  );
}

// One model or none, and the small buttons that go with it.
export function FileLine({ note, license = false, children }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  return (
    <div className="mt-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {note && <span className="mr-1 break-all tabular-nums text-muted2">{note}</span>}
        {children}
      </div>
      {license && <div className="mt-1 text-warn">{t("file.license")}</div>}
    </div>
  );
}

// A model that is downloaded: { bytes, progress, begun, present, failed }.
// `progress` is null while nothing is coming in; `begun` is how much there is
// of one that stopped (both 0 to 1). One that goes on has what is there read
// again first, and its `progress` starts at 0 for that.
const share = ({ progress, begun = 0 }) => Math.max(progress ?? 0, begun);
const coming = ({ progress }) => progress != null;

// "Downloading 662 MB / 1.54 GB". Nothing for one that wasn't begun: its button has the size.
export function DownloadStatus({ download }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis.download" });
  const size = share(download) > 0 || coming(download) ? formatDownload(download.bytes, share(download)) : "";
  if (coming(download)) return <Status>{t("running", { size })}</Status>;
  if (download.failed) return <Status failed role="alert">{t("interrupted", { size }).trim()}</Status>;
  return size && <Status>{t("begun", { size })}</Status>;
}

export function DownloadBar({ download }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis.download" });
  if (download.present || !(coming(download) || download.begun > 0)) return null;
  return <ProgressBar value={share(download)} still={!coming(download)} label={t("label")} />;
}

export function DownloadButton({ download, disabled, onAction, small = false }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis.download" });
  if (coming(download)) {
    return (
      <>
        <Status>{Math.floor(share(download) * 100)}%</Status>
        <RowButton onClick={() => onAction("cancel")}>{t("cancel")}</RowButton>
      </>
    );
  }
  const begun = download.begun > 0;
  return (
    <>
      {begun && (
        <IconActionButton title={t("discard")} disabled={disabled} onClick={() => onAction("discard")}><Trash2 /></IconActionButton>
      )}
      <RowButton icon={Download} small={small} disabled={disabled} onClick={() => onAction("download")}>
        {begun ? t("resume") : download.failed ? t("retry") : t("start", { size: formatDownload(download.bytes, null) })}
      </RowButton>
    </>
  );
}

// `verb`: what the button that does it says.
export function ConfirmAction({ message, verb, disabled, onCancel, onConfirm }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  return (
    <div role="group" aria-label={message} className="flex flex-wrap items-center gap-2 text-xs text-text">
      <span className="min-w-40 flex-1">{message}</span>
      <RowButton onClick={onCancel}>{t("download.cancel")}</RowButton>
      <RowButton disabled={disabled} onClick={onConfirm}>{verb}</RowButton>
    </div>
  );
}
