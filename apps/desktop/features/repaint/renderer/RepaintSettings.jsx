import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { ActiveRadio, Group, Callout, IconActionButton, SecondaryButton } from "../../../src/components/settings/SettingsPrimitives";
import { getProviderType, ProviderModal } from "./providers";
import { dedupeModels } from "../../../src/utils/aiModels";
import {
  activateProvider, modelsFor, refreshModels, removeProvider, saveProvider, selectModel, useRepaintPreferences,
} from "./preferences";
import { Select } from "../../../src/ui";

export default function RepaintSettings() {
  const { t } = useTranslation("settings");
  const prefs = useRepaintPreferences();
  const [modal, setModal] = useState(null); // { mode: "new"|"edit", instance }
  const [refreshing, setRefreshing] = useState({});

  async function refresh(inst) {
    setRefreshing((r) => ({ ...r, [inst.id]: true }));
    try {
      await refreshModels(inst);
    } finally {
      setRefreshing((r) => ({ ...r, [inst.id]: false }));
    }
  }

  async function handleSave(inst, tokenValue) {
    await saveProvider(inst, tokenValue, modal.mode);
    setModal(null);
  }

  async function handleDelete(instanceId) {
    await removeProvider(instanceId);
    setModal(null);
  }

  if (!prefs) return null;

  return (
    <div>
      <Group
        title={t("repaint:settings.providers")}
        subtitle={t("repaint:settings.providersSubtitle")}
      >
        <div className="py-3">
        {prefs.providers.length === 0 && (
          <div className="mb-2.5"><Callout>{t("repaint:settings.noProvider")}</Callout></div>
        )}

        <div className="flex flex-col gap-1.5">
          {prefs.providers.map((inst) => {
            const tmpl = getProviderType(inst.type);
            const active = prefs.activeProvider === inst.id;
            return (
              <div
                key={inst.id}
                className={[
                  "flex items-center gap-3 rounded-[8px] px-3 py-2.5 bg-[var(--sub-card)]",
                  active ? "shadow-[inset_0_0_0_1.5px_rgb(var(--accent-color))]" : "",
                ].join(" ")}
              >
                <ActiveRadio
                  active={active}
                  onClick={() => activateProvider(inst.id)}
                  title={active ? t("repaint:settings.activeProvider") : t("repaint:settings.makeActive")}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[12px] font-medium text-text">{inst.name}</span>
                    {active && (
                      <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                        {t("providers.active")}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-muted2">{tmpl?.label || inst.type}</div>
                </div>
                <Select
                  size="md"
                  value={prefs.selectedModels?.[inst.id] || ""}
                  onChange={(id) => selectModel(inst.id, id)}
                  className="w-[180px] shrink-0"
                  options={dedupeModels(modelsFor(prefs, inst)).map((m) => ({ value: m.id, label: m.name || m.id }))}
                />
                <IconActionButton
                  onClick={() => refresh(inst)}
                  title={t("repaint:settings.refreshModels")}
                  disabled={refreshing[inst.id]}
                >
                  <RefreshCw className={`h-3 w-3 ${refreshing[inst.id] ? "animate-spin" : ""}`} />
                </IconActionButton>
                <IconActionButton
                  onClick={() => setModal({ mode: "edit", instance: inst })}
                  title={t("repaint:settings.editProvider")}
                >
                  <Pencil className="h-3 w-3" />
                </IconActionButton>
                <IconActionButton
                  onClick={() => handleDelete(inst.id)}
                  title={t("repaint:settings.removeProvider")}
                  danger
                >
                  <Trash2 className="h-3 w-3" />
                </IconActionButton>
              </div>
            );
          })}
        </div>

        <div className="mt-2.5">
          <SecondaryButton onClick={() => setModal({ mode: "new", instance: null })}>
            <span className="inline-flex items-center gap-1"><Plus className="h-3 w-3" /> {t("repaint:settings.addProvider")}</span>
          </SecondaryButton>
        </div>
        </div>
      </Group>

      {modal && (
        <ProviderModal
          mode={modal.mode}
          instances={prefs.providers}
          instance={modal.instance}
          onSave={handleSave}
          onDelete={handleDelete}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
