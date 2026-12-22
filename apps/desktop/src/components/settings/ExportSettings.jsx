import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { DEFAULT_QUALITY } from "../../../shared/saveQuality.mjs";
import api from "../../api";
import { setPresets, useExportPresets, validSubfolder } from "../../exports/presets";
import ExportPresetPicker from "../ExportPresetPicker";
import { Group, FieldRow, Select, TextInput, NumberInput, SecondaryButton, IconActionButton } from "./SettingsPrimitives";

export default function ExportSettings() {
  const { t } = useTranslation("settings", { keyPrefix: "exports" });
  const { presets, preset } = useExportPresets();
  const [choosing, setChoosing] = useState(false);

  function add() {
    let n = 1;
    while (presets.some((p) => p.name === t("newName", { n }))) n++;
    const next = {
      id: crypto.randomUUID(), name: t("newName", { n }),
      destination: "ask", folder: "", subfolder: "", format: "jpeg", quality: DEFAULT_QUALITY,
    };
    setPresets([...presets, next], next.id);
  }

  function patch(values) {
    setPresets(presets.map((p) => p === preset ? { ...p, ...values } : p), preset.id);
  }

  async function chooseFolder() {
    setChoosing(true);
    try {
      const folder = await api.pickDirectory({ defaultPath: preset.folder || undefined });
      if (folder) patch({ destination: "fixed", folder });
    } finally {
      setChoosing(false);
    }
  }

  return (
    <Group title={t("title")} subtitle={t("subtitle")}>
      <FieldRow label={t("active")} hint={!preset ? t("defaultHint") : undefined}>
        <ExportPresetPicker settings disabled={choosing} />
        <SecondaryButton onClick={add} disabled={choosing}><Plus className="mr-1 h-3.5 w-3.5" />{t("add")}</SecondaryButton>
        {preset && (
          <IconActionButton title={t("remove")} danger disabled={choosing}
            onClick={() => setPresets(presets.filter((p) => p !== preset), "")}><Trash2 /></IconActionButton>
        )}
      </FieldRow>
      {preset && (
        <>
          <FieldRow label={t("name")}>
            <TextInput size="md" aria-label={t("name")} value={preset.name} maxLength={48} disabled={choosing}
              placeholder={t("untitled")} onChange={(name) => patch({ name })} />
          </FieldRow>
          <FieldRow label={t("destination")} hint={preset.destination === "source" ? t("first") : undefined}>
            <Select size="md" aria-label={t("destination")} value={preset.destination} disabled={choosing}
              onChange={(destination) => destination === "fixed" && !preset.folder ? chooseFolder() : patch({ destination })}>
              {["ask", "fixed", "source"].map((key) => <option key={key} value={key}>{t(key)}</option>)}
            </Select>
          </FieldRow>
          {preset.destination === "fixed" && (
            <FieldRow label={<span className="block break-all">{preset.folder}</span>}>
              <SecondaryButton onClick={chooseFolder} disabled={choosing}>{t("choose")}</SecondaryButton>
            </FieldRow>
          )}
          {preset.destination === "source" && (
            <FieldRow label={t("subfolder")} hint={!validSubfolder(preset.subfolder) ? t("invalid") : undefined}>
              <TextInput size="md" aria-label={t("subfolder")} value={preset.subfolder} maxLength={80}
                aria-invalid={!validSubfolder(preset.subfolder)} placeholder={t("optional")} onChange={(subfolder) => patch({ subfolder })} />
            </FieldRow>
          )}
          <FieldRow label={t("format")}>
            <Select size="md" aria-label={t("format")} value={preset.format} disabled={choosing}
              onChange={(format) => patch({ format })}>
              <option value="jpeg">{t("jpeg")}</option>
              <option value="png">{t("png")}</option>
            </Select>
          </FieldRow>
          {preset.format === "jpeg" && (
            <FieldRow label={t("quality")}>
              <NumberInput ariaLabel={t("quality")} size="md" className="w-16" suffix="%" min={1} max={100} decimals={0}
                value={preset.quality} disabled={choosing} onChange={(quality) => patch({ quality })} />
            </FieldRow>
          )}
          <div className="py-3 text-[11px] leading-snug text-muted2">{t("naming")}</div>
        </>
      )}
    </Group>
  );
}
