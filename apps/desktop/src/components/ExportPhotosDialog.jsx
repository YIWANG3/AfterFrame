import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { DEFAULT_QUALITY } from "../../shared/saveQuality.mjs";
import api from "../api";
import { exportDirectory, exportName, exportOptions, inFolder, presetFolder, useExportPresets } from "../exports/presets";
import { Button, Modal, Select } from "../ui";
import { fileName } from "../utils/format";
import ExportPresetPicker from "./ExportPresetPicker";

// The selection is captured when the dialog opens. Export full-size copies
// without registering them as edits or changing the originals.
export default function ExportPhotosDialog({ items, onClose, pushToast }) {
  const { t } = useTranslation("app");
  const { t: settings } = useTranslation("settings");
  const { preset } = useExportPresets();
  const [format, setFormat] = useState("jpeg");
  const [progress, setProgress] = useState(null);
  const stop = useRef(false);
  const options = preset ?? { destination: "ask", format, quality: DEFAULT_QUALITY };
  const ask = options.destination === "ask";
  const base = presetFolder(options, items[0].image_path);
  const folder = options.destination === "source" && options.subfolder ? inFolder(base, options.subfolder) : base;
  const title = t("exportPhotos.title", { count: items.length });

  async function run() {
    if (progress !== null) return;
    setProgress(0);
    stop.current = false;
    try {
      const dir = await exportDirectory(options, items[0].image_path, t);
      if (!dir) return;
      let saved = 0;
      let failed = 0;
      let firstError;
      for (const item of items) {
        if (stop.current) break;
        const path = item.image_path;
        const name = fileName(path);
        try {
          // Ask for the full RAW render. Never substitute a smaller thumbnail.
          const source = item.asset_type === "raw" ? (await api.rawEditSource({ path }))?.path : path;
          if (!source) throw new Error(t("exportPhotos.unavailable"));
          const output = exportName(name, options);
          await api.processAndSave({
            sourcePath: source, metadataPath: path, savePath: inFolder(dir, output),
            ...exportOptions(options, true),
          });
          saved++;
        } catch (error) {
          if (error.spaceError) {
            firstError = [name, error.message].join(" · ");
            failed = items.length - saved;
            break;
          }
          failed++;
          firstError ??= [name, error.message].join(" · ");
        }
        setProgress(saved + failed);
      }
      if (saved) pushToast({ title: t("exportPhotos.done", { count: saved }), message: dir, ttl: 5000 });
      if (failed) pushToast({ title: t("exportPhotos.failed", { count: failed }), message: firstError, tone: "error", ttl: 8000 });
      if (saved || stop.current) onClose();
    } catch (error) {
      pushToast({ title: t("exportPhotos.failed", { count: items.length }), message: error.message, tone: "error", ttl: 8000 });
    } finally {
      setProgress(null);
    }
  }

  const busy = progress !== null;
  function cancel() {
    if (busy) stop.current = true;
    else onClose();
  }

  return (
    <Modal onClose={cancel} cardProps={{ role: "dialog", "aria-modal": true, "aria-label": title }} className="p-5 text-text">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold">
        <Download className="h-4 w-4 text-accent" />{title}
      </h2>
      <div className="my-4 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 text-[12px]">
        <span className="text-muted">{settings("exports.preset")}</span>
        <ExportPresetPicker wide disabled={busy} />
        <span className="text-muted">{settings("exports.format")}</span>
        {preset ? (
          <span>{settings(`exports.${preset.format}`)}{preset.format === "jpeg" && ` · ${preset.quality}%`}</span>
        ) : (
          <Select size="md" aria-label={settings("exports.format")} value={format} onChange={setFormat} disabled={busy} className="max-w-[210px]">
            <option value="jpeg">{settings("exports.jpeg")} · {options.quality}%</option>
            <option value="png">{settings("exports.png")}</option>
          </Select>
        )}
        <span className="text-muted">{settings("exports.destination")}</span>
        <span className="break-all">{ask ? settings("exports.ask") : folder}</span>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-border/50 pt-4">
        <Button variant="secondary" onClick={cancel}>{t("actions.cancel", { ns: "common" })}</Button>
        <Button variant="primary" autoFocus onClick={run} disabled={busy}>
          {busy ? t("exportingProgress", { ns: "collage", done: progress, total: items.length })
            : ask ? t("exportPhotos.choose") : settings("shortcuts.actions.app.export")}
        </Button>
      </div>
    </Modal>
  );
}
