import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, Pin, PinOff, Search, X } from "lucide-react";
import api from "../api";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { TextInput } from "../ui/fields";
import { fileName } from "../utils/format";
import { closeQuestion } from "./confirm";
import { leaveEdits, withoutEditor } from "./editor/openEdits";

export function showCatalogHistory() {
  window.dispatchEvent(new Event("afterframe:catalog-history"));
}

export default function CatalogHistory({ current, onSwitch, onShow }) {
  const { t } = useTranslation("app", { keyPrefix: "history" });
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState("");
  const [missing, setMissing] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const close = () => { if (!running.current) setRows(null); };

  async function act(action, path) {
    if (running.current) return;
    const switches = action === "open" || action === "locate";
    running.current = true;
    setBusy(true);
    setConfirmClear(false);
    try {
      let chosen;
      if (switches) {
        chosen = await api.catalogHistory({ action: "choose", path, about: { isLost: action === "locate" } });
        if (!chosen || !(await leaveEdits())) return;
        // Main has switched before it answers: a question that is open is about the library left.
        closeQuestion();
      }
      const result = await (switches
        ? withoutEditor(() => api.catalogHistory({ action: "open", path, chosen })) : api.catalogHistory({ action, path }));
      if (result?.missing) setMissing(path);
      else if (result?.path) {
        await onSwitch(result.path, { switched: result });
        setRows(null);
      } else if (Array.isArray(result)) {
        setRows(result);
        if (action !== "pin") setMissing(null);
      }
    } catch { setMissing(path); }
    finally { setBusy(false); running.current = false; }
  }

  const show = useEffectEvent(async (recent) => {
    if (running.current) return;
    onShow();
    setSearch("");
    await act("list");
    if (recent) await act("open", recent);
  });

  useEffect(() => {
    const all = () => void show(null);
    const unsub = api.onMenuAction((action) => {
      if (action === "catalog:history") all();
      if (action.startsWith("catalog:recent:")) void show(action.slice("catalog:recent:".length));
    });
    window.addEventListener("afterframe:catalog-history", all);
    return () => { unsub?.(); window.removeEventListener("afterframe:catalog-history", all); };
  }, []);

  if (!rows) return null;
  const shown = rows.filter((r) => r.path.toLowerCase().includes(search.toLowerCase().trim()))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  return (
    <Modal portal backdrop="app" size="w-full max-w-[620px]" onClose={close}
      cardProps={{ role: "dialog", "aria-label": t("title") }} className="flex max-h-[80vh] flex-col p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-text">{t("title")}</h2>
        <Button variant="icon" aria-label={t("close")} onClick={close}><X size={16} /></Button>
      </div>
      <TextInput size="lg" autoFocus className="mb-2" leading={<Search size={16} />}
        value={search} placeholder={t("search")} onChange={setSearch} />
      {missing && <p role="alert" className="break-all py-2 text-xs text-amber-600">{t("missing")} {missing}</p>}
      <div className="min-h-0 overflow-auto">
        {!shown.length && <p className="py-8 text-center text-xs text-muted">{t("empty")}</p>}
        {shown.map((row) => (
          <div key={row.path} className="flex items-center gap-2 border-b border-border/50 py-2">
            <Button variant="icon" size="sm" title={t(row.pinned ? "unpin" : "pin")} disabled={busy}
              onClick={() => act("pin", row.path)}>{row.pinned ? <PinOff size={16} className="text-accent" /> : <Pin size={16} />}</Button>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left hover:bg-hover"
              disabled={busy || row.path === current} title={row.path} onClick={() => act("open", row.path)}>
              <FolderOpen size={16} className="shrink-0 text-accent" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-text">{fileName(row.path).replace(/\.afcatalog$/i, "")}</span>
                <span dir="rtl" className="block truncate text-left text-[11px] text-muted"><bdi>{row.path}</bdi></span>
              </span>
            </button>
            {row.path === current ? <span className="px-2 text-[11px] text-accent">{t("current")}</span> :
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("locate", row.path)}>{t("locate")}</Button>}
            <Button size="sm" variant="icon" title={t("forget")} disabled={busy} onClick={() => act("forget", row.path)}><X size={16} /></Button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-end gap-2 text-xs text-muted">
        {confirmClear && <>{t("clearConfirm")}<Button size="sm" onClick={() => setConfirmClear(false)}>{t("cancel")}</Button></>}
        <Button size="sm" variant={confirmClear ? "destroy" : "ghost"} disabled={busy || !rows.length}
          onClick={() => confirmClear ? act("clear") : setConfirmClear(true)}>{t("clear")}</Button>
      </div>
    </Modal>
  );
}
