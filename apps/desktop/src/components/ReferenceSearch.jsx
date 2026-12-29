import { useEffect, useRef, useState } from "react";
import { ImagePlus, ScanSearch, X } from "lucide-react";
import { ClipboardPaste } from "../ui/washedIcons";
import { useTranslation } from "react-i18next";
import api from "../api";
import { Button, Modal, Spinner, cx } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";

export default function ReferenceSearch({ catalogPath, onClose, onFound }) {
  const { t } = useTranslation("nav", { keyPrefix: "reference" });
  const dialog = useRef(null);
  const picker = useRef(null);
  const active = useRef(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  function cancel() {
    const id = active.current;
    active.current = null;
    if (id) void api.cancelReference(id).catch(() => {});
  }
  useEffect(() => cancel, []);
  function close() {
    cancel();
    onClose();
  }

  // A null list is an explicit request to read the clipboard. Never fall
  // through to it after an empty drop, cancelled picker or unreadable file.
  async function search(files) {
    if (active.current) return;
    // Disabling the focused picker or paste button would leave focus on
    // document.body. Keep keyboard retries in this dialog even on errors.
    dialog.current?.focus({ preventScroll: true });
    if (files && files.length !== 1) return setError("oneImage");
    const file = files?.[0];
    if (file?.size > 32 * 1024 * 1024) return setError("tooLarge");
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError(null);
    try {
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
      if (active.current !== id) return;
      const result = await api.searchReference({ id, catalogPath, bytes, clipboard: !file });
      if (active.current !== id) return;
      if (result?.error === "cancelled") onClose();
      else if (!result?.ids?.length) setError(result?.error || "failed");
      else onFound(result);
    } catch {
      if (active.current === id) setError("failed");
    } finally {
      if (active.current === id) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Modal
      size="w-full max-w-[408px]" className="focus:outline-none" onClose={close}
      cardProps={{ ref: dialog, tabIndex: -1, role: "dialog", "aria-label": t("title"), "data-testid": "reference-dialog", [TOP_LAYER_ATTR]: "true" }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = busy ? "none" : "copy";
        setOver(true);
      }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false); }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void search(event.dataTransfer.files);
      }}
      onPaste={(event) => {
        event.preventDefault();
        // Let Chromium deliver the actual file from Finder or Explorer.
        // A native bitmap read can return only the file icon in that case.
        event.stopPropagation();
        const files = event.clipboardData.files;
        void search(files.length ? files : null);
      }}
    >
      <div className="p-4">
        <div className="mb-3 flex items-center gap-2">
          <ScanSearch size={16} className="text-accent" />
          <h2 className="flex-1 text-sm font-semibold text-text">{t("title")}</h2>
          <Button size="xs" variant="icon" aria-label={t("cancel")} onClick={close}><X size={16} /></Button>
        </div>
        <input type="file" hidden ref={picker} data-testid="reference-file"
          accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.heif,.heic,.avif,.jxl"
          onChange={(event) => {
            if (event.target.files.length) void search(event.target.files);
            event.target.value = "";
          }} />
        <button type="button" autoFocus disabled={busy} onClick={() => picker.current.click()}
          className={cx("flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 transition-colors",
            over ? "border-accent bg-accent/10" : "border-border bg-app hover:border-accent hover:bg-hover")}>
          {busy ? <Spinner className="mb-1 h-6 w-6" /> : <ImagePlus size={26} className="mb-1 text-accent stroke-[1.5]" />}
          <span className="text-[13px] font-medium text-text">{t(busy ? "busy" : "choose")}</span>
          <span className="text-[11px] text-muted">{t("private")}</span>
        </button>
        {error && <p role="alert" className="mt-3 text-xs text-rose-500">{t(error)}</p>}
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[11px] leading-relaxed text-muted">{t(api.platform === "darwin" ? "vision" : "hash")}</span>
          <Button size="sm" disabled={busy} className="shrink-0 gap-1.5" onClick={() => void search(null)}>
            <ClipboardPaste size={16} />{t("paste")}
            <kbd className="ml-1 text-[10px] text-muted">{t(api.platform === "darwin" ? "macKey" : "winKey")}</kbd>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
