import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { DEFAULT_QUALITY } from "../../shared/saveQuality.mjs";
import { EXPORT_FORMATS } from "../../shared/formats.mjs";
import api from "../api";
import { exportDirectory, inFolder, presetFolder, useExportPresets } from "../exports/presets";
import { Button, Modal, Select } from "../ui";
import { initialCompression, compressionRule } from "../exports/photoCompression";
import { validCompression } from "../../shared/photoCompression.mjs";
import PhotoCompressionFields from "./PhotoCompressionFields";
import PhotoExportResults from "./PhotoExportResults";
import PhotoExportPreview from "./PhotoExportPreview";
import { usePhotoPreview } from "../exports/usePhotoPreview";
import ExportPresetPicker from "./ExportPresetPicker";
import PhotoSizeFields from "./PhotoSizeFields";
import { initialSize, sizeRule } from "../exports/photoSize";
import { validSize } from "../../shared/photoSize.mjs";

function Background({ count, value, onChange, disabled }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos" });
  const [custom, setCustom] = useState(!["#ffffff", "#000000"].includes(value));
  return (
    <>
      <span className="text-muted">{t("background")}</span>
      <div>
        <div className="flex items-center gap-2">
          <Select size="md" aria-label={t("background")} value={custom ? "custom" : value} disabled={disabled}
            onChange={(next) => {
              setCustom(next === "custom");
              if (next !== "custom") onChange(next);
            }}>
            <option value="#ffffff">{t("white")}</option>
            <option value="#000000">{t("black")}</option>
            <option value="custom">{t("custom")}</option>
          </Select>
          {custom ? <input type="color" aria-label={t("custom")} value={value} disabled={disabled}
            className="h-7 w-9 cursor-pointer" onChange={(event) => onChange(event.target.value)} />
            : <span aria-hidden="true" className="h-5 w-5 rounded border border-border" style={{ background: value }} />}
        </div>
        <p className="mt-1 text-[11px] text-muted">{t("affected", { count })}</p>
      </div>
    </>
  );
}

// Read headers in small groups. Keep the original order and the exact version
// the user saw, even when two selected photos share a name.
async function inspect(items, stopped) {
  const rows = [];
  for (let i = 0; i < items.length; i += 16) {
    if (stopped()) return null;
    const group = items.slice(i, i + 16);
    const info = await api.inspectPhotoExport(group.map((item) => item.image_path));
    group.forEach((item, j) => rows.push({ item, ...info[j] }));
  }
  return rows;
}

// The selection is captured when the dialog opens. The format override lives
// here, so WebP never leaks into the shared Save As, Split and Collage presets.
export default function ExportPhotosDialog({ items, onClose, pushToast }) {
  const { t } = useTranslation("app");
  const { t: settings } = useTranslation("settings");
  const { preset } = useExportPresets();
  const [override, setOverride] = useState(null);
  const [background, setBackground] = useState("#ffffff");
  const [resize, setResize] = useState(initialSize);
  const [sample, setSample] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [metadata, setMetadata] = useState("keep");
  const size = sizeRule(resize);
  const [compressionFields, setCompressionFields] = useState(initialCompression);
  const [completed, setCompleted] = useState([]);
  const [cancelled, setCancelled] = useState(false);
  const active = useRef(null);
  const [toInspect, setToInspect] = useState(items);
  const [retry, setRetry] = useState(false);
  const [rows, setRows] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const stop = useRef(false);
  const options = preset ?? { destination: "ask", format: "jpeg", quality: DEFAULT_QUALITY };
  const ask = options.destination === "ask";
  const format = override?.preset === preset ? override.format : options.format;
  const compression = compressionRule(compressionFields, format, options);
  const valid = validSize(size) && validCompression(format, compression);
  const showResults = compression.mode === "limit" || compression.optimize ||
    (compression.mode === "quality" && compressionFields.quality !== null);
  const base = presetFolder(options, items[0].image_path);
  const folder = options.destination === "source" && options.subfolder ? inFolder(base, options.subfolder) : base;
  const title = t("exportPhotos.title", { count: items.length });
  const busy = progress !== null;
  const count = rows?.length ?? toInspect.length;
  const finished = retry && rows?.length === 0 && !error;
  const alpha = rows?.filter((row) => !row.problem && row.alpha).length ?? 0;
  const candidates = rows?.filter((row) => !row.problem) ?? [];
  const example = candidates.find((row) => row.version === sample) ?? candidates[0];
  const ready = candidates.length > 0;
  const expanded = previewOpen && ready;
  function forPhoto(row) {
    return { source: row.item.image_path, version: row.version, format, background, size, compression, metadata };
  }
  const preview = usePhotoPreview(expanded && valid ? forPhoto(example) : null);
  const waiting = expanded && valid && !preview;

  useEffect(() => {
    let closed = false;
    stop.current = false;
    inspect(toInspect, () => closed).then((result) => {
      if (!closed) setRows(result);
    }).catch((err) => {
      if (!closed) {
        setError(err.message);
        setRows([]);
      }
    });
    return () => {
      closed = true;
      stop.current = true;
      if (active.current) api.cancelPhotoExport(active.current).catch(() => {});
    };
  }, [toInspect]);

  function recheck() {
    setError("");
    setRows(null);
    setToInspect(rows.length ? rows.map((row) => row.item) : [...toInspect]);
  }

  async function run() {
    if (busy || !ready || !valid || waiting) return;
    setCancelled(false);
    setProgress(0);
    setError("");
    stop.current = false;
    try {
      const dir = await exportDirectory(options, items[0].image_path, t);
      if (!dir || stop.current) return;
      const remaining = [];
      const saved = [];
      active.current = crypto.randomUUID();
      for (const [index, row] of rows.entries()) {
        if (stop.current) {
          remaining.push(...rows.slice(index));
          break;
        }
        if (row.problem) {
          remaining.push(row);
        } else {
          try {
            const result = await api.exportPhotoCopy({
              ...forPhoto(row), folder: dir, id: active.current, previewId: row === example ? preview?.id : undefined,
            });
            if (result.problem === "cancelled") {
              remaining.push(...rows.slice(index));
              break;
            }
            if (result.problem === "limit") remaining.push({ ...row, miss: result });
            else if (result.problem) remaining.push({ ...row, miss: null, problem: result.problem });
            else saved.push(result);
            if (result.problem === "write") {
              remaining.push(...rows.slice(index + 1));
              break;
            }
          } catch (err) {
            setError(err.message);
            remaining.push(...rows.slice(index));
            break;
          }
        }
        setProgress(index + 1);
      }
      if (saved.length) pushToast({ title: t("exportPhotos.done", { count: saved.length }), message: dir, ttl: 5000 });
      if (!remaining.length && !showResults && !completed.length) onClose();
      else {
        setCancelled(stop.current);
        setCompleted((earlier) => earlier.concat(saved));
        setRows(remaining);
        setRetry(true);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      active.current = null;
      setProgress(null);
    }
  }

  function cancel() {
    if (!busy) return onClose();
    stop.current = true;
    if (active.current) api.cancelPhotoExport(active.current).catch(() => {});
  }

  return (
    <Modal onClose={cancel} cardProps={{ role: "dialog", "aria-modal": true, "aria-label": title }}
      size={expanded ? "w-full max-w-[1180px] max-h-[90vh]" : "w-full max-w-[430px] max-h-[90vh]"}
      className="flex flex-col p-5 text-text">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold">
        <Download className="h-4 w-4 text-accent" />{title}
      </h2>
      <div className={"my-4 min-h-0 overflow-y-auto text-[12px] " +
        (expanded ? "grid gap-5 min-[780px]:grid-cols-[345px_minmax(0,1fr)]" : "")}>
        <div>
          <div className={finished ? "hidden" : "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3"}>
            <span className="text-muted">{settings("exports.preset")}</span>
            <ExportPresetPicker wide disabled={busy} onSelect={() => { setOverride(null); setCompressionFields(initialCompression); }} />
            <span className="text-muted">{settings("exports.format")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Select size="md" aria-label={settings("exports.format")} value={format} disabled={busy}
                onChange={(next) => {
                  setOverride({ preset, format: next });
                  setCompressionFields((old) => ({ ...old, quality: null }));
                }}>
                {Object.entries(EXPORT_FORMATS).map(([key, spec]) => (
                  <option key={key} value={key}>{spec.label}</option>
                ))}
              </Select>
              {preset && format !== preset.format && <span className="text-[11px] text-muted">{t("exportPhotos.override")}</span>}
            </div>
            {format === "jpeg" && alpha > 0 && (
              <Background count={alpha} value={background} onChange={setBackground} disabled={busy} />
            )}
            <PhotoSizeFields value={resize} rule={size} onChange={setResize} disabled={busy}
              rows={candidates} example={example} onExample={setSample} />
            <PhotoCompressionFields format={format} value={compressionFields} rule={compression}
              onChange={setCompressionFields} disabled={busy} />
            <span className="self-start pt-1.5 text-muted">{t("exportPhotos.metadata.label")}</span>
            <div className="min-w-0">
              <Select size="md" className="max-w-full" aria-label={t("exportPhotos.metadata.label")}
                disabled={busy} value={metadata} onChange={setMetadata}>
                {["keep", "location", "credit", "strip"].map((key) => (
                  <option key={key} value={key}>{t("exportPhotos.metadata." + key)}</option>
                ))}
              </Select>
              {metadata !== "keep" && (
                <p className="mt-1 text-[11px] text-muted">{t("exportPhotos.metadata." + metadata + "Note")} {t("exportPhotos.metadata.warning")}</p>
              )}
            </div>
            <span className="text-muted">{settings("exports.destination")}</span>
            <span className="break-all">{ask ? settings("exports.ask") : folder}</span>
          </div>
          <PhotoExportResults completed={completed} rows={rows} retry={retry} cancelled={cancelled} />
          {error && <p role="alert" className="mt-3 break-words text-error">{error}</p>}
        </div>
        {expanded && <PhotoExportPreview rows={candidates} example={example} sample={preview}
          disabled={busy} valid={valid} limited={compression.mode === "limit"} onChange={setSample} />}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-4">
        {ready && <Button className="mr-auto" disabled={busy} aria-expanded={expanded}
          onClick={() => setPreviewOpen(!expanded)}>{t(expanded ? "exportPhotos.preview.hide" : "exportPhotos.preview.open")}</Button>}
        <Button onClick={cancel}>{!busy && retry ? t("exportPhotos.close") : t("actions.cancel", { ns: "common" })}</Button>
        {rows && !ready && !busy ? (
          (error || rows.some((row) => row.problem !== "multiple")) &&
            <Button variant="primary" onClick={recheck}>{t("exportPhotos.checkAgain")}</Button>
        ) : (
          <Button variant="primary" autoFocus onClick={run} disabled={busy || !valid || waiting} aria-busy={busy || !rows || undefined}
            aria-disabled={!ready || busy || !valid || waiting}>
            {busy ? t("exportingProgress", { ns: "collage", done: progress, total: count })
              : !rows ? t("exportPhotos.checking") : ask ? t("exportPhotos.choose")
                : retry ? t("exportPhotos.retry") : settings("shortcuts.actions.app.export")}
          </Button>
        )}
      </div>
    </Modal>
  );
}
