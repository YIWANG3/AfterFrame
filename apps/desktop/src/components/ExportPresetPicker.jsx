import { useTranslation } from "react-i18next";
import { useExportPresets } from "../exports/presets";
import { Select } from "../ui";

// The same selection in the editor, collage and Settings. Opening Settings
// from a tool leaves its canvas and the selected preset in place.
export default function ExportPresetPicker({ disabled, settings = false, wide = settings, onSelect, onManage }) {
  const { presets, preset, select } = useExportPresets();
  const { t } = useTranslation("settings");
  const destination = preset?.destination === "fixed" ? preset.folder : preset && t(`exports.${preset.destination}`);
  function change(id) {
    if (id === "manage") {
      window.dispatchEvent(new CustomEvent("afterframe:open-settings", { detail: { tab: "export" } }));
      onManage?.();
    } else {
      select(id);
      onSelect?.();
    }
  }
  return (
    <Select
      aria-label={t("exports.preset")}
      title={preset ? [preset.name, destination, t(`exports.${preset.format}`)].join(" · ") : t("exports.preset")}
      size={wide ? "md" : "sm"}
      className={wide ? "max-w-[210px]" : "max-w-[132px] shrink truncate"}
      value={preset?.id ?? ""}
      onChange={change}
      disabled={disabled}
    >
      <option value="">{t(wide || presets.length ? "exports.defaults" : "exports.preset")}</option>
      {presets.map((p) => <option key={p.id} value={p.id}>{p.name.trim() || t("exports.untitled")}</option>)}
      {!settings && <option value="manage">{t("exports.manage")}</option>}
    </Select>
  );
}
