import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, Plus, Minus, Undo2 } from "lucide-react";
import api from "../../api";
import { shortcutLabel, useShortcuts } from "../../shortcuts/store";
import { Group, FieldRow, IconActionButton, SecondaryButton, Select } from "./SettingsPrimitives";
import McpConnectionGroup from "./McpConnectionGroup";

// Integrations that belong to this app installation. Catalog-specific watched
// directories live in Library so their ownership is visible at the point of use.
export default function IntegrationsSettings({ editors = [], onEditorsChange }) {
  const { t } = useTranslation("settings");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useShortcuts();
  const shortcut = shortcutLabel("photo.openExternal");
  const visible = editors.filter((ed) => !ed.hidden);
  const defaultEditor = visible.find((ed) => ed.isDefault);
  const hidden = editors.filter((ed) => ed.hidden);

  // Pick up newly installed versions when visiting Settings, as on launch.
  useEffect(() => {
    let active = true;
    Promise.resolve(api.detectEditors()).then((list) => {
      if (active && Array.isArray(list)) onEditorsChange(list);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [onEditorsChange]);

  async function changeEditor(update) {
    setBusy(true);
    setError(false);
    try {
      const list = await update();
      if (list === null) return; // picker cancelled
      if (Array.isArray(list)) onEditorsChange(list);
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Group title={t("integrations.editorsTitle")} subtitle={t("integrations.editorsSubtitle")}>
        {visible.length > 0 && (
          <FieldRow
            label={t("integrations.defaultEditor")}
            hint={shortcut ? t("integrations.defaultEditorHint", { shortcut }) : t("integrations.noEditorShortcut")}
          >
            <Select
              aria-label={t("integrations.defaultEditor")}
              size="md"
              className="max-w-[220px]"
              disabled={busy}
              value={defaultEditor?.appPath ?? ""}
              onChange={(appPath) => changeEditor(() => api.setDefaultEditor(appPath || null))}
            >
              <option value="">{t("integrations.noDefaultEditor")}</option>
              {visible.map((ed) => (
                <option key={ed.appPath} value={ed.appPath} title={ed.appPath}>{ed.label}</option>
              ))}
            </Select>
          </FieldRow>
        )}
        {visible.length === 0 && (
          <div className="py-3 text-[11px] text-muted2">{t("integrations.noEditors")}</div>
        )}
        {visible.map((ed) => (
          <FieldRow
            key={ed.appPath}
            label={(
              <span className="flex items-center gap-2">
                {ed.icon && <img src={ed.icon} alt="" className="h-4 w-4" />}
                <span className="truncate">{ed.label}</span>
              </span>
            )}
            hint={<span className="block truncate" title={ed.appPath}>{ed.appPath}</span>}
          >
            <IconActionButton title={t("library.revealInFinder")} onClick={() => api.revealPath(ed.appPath)}>
              <FolderOpen />
            </IconActionButton>
            <IconActionButton title={t("integrations.removeEditor", { name: ed.label })} disabled={busy} onClick={() => changeEditor(() => api.setEditorVisible(ed.appPath, false))}>
              <Minus />
            </IconActionButton>
          </FieldRow>
        ))}
        <div className="flex flex-wrap items-center gap-2 py-3">
          <SecondaryButton disabled={busy} onClick={() => changeEditor(api.addEditor)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t("integrations.addEditor")}
          </SecondaryButton>
          {hidden.map((ed) => (
            <SecondaryButton key={ed.appPath} disabled={busy} onClick={() => changeEditor(() => api.setEditorVisible(ed.appPath, true))}>
              <Undo2 className="mr-1.5 h-3.5 w-3.5" />
              {t("integrations.restoreEditor", { name: ed.label })}
            </SecondaryButton>
          ))}
          {error && <span role="alert" className="text-[11px] text-error">{t("integrations.editorsError")}</span>}
        </div>
      </Group>
      <McpConnectionGroup />
    </div>
  );
}
