import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, Cpu, FolderPlus, LoaderCircle, PawPrint, Play, Trash2, UsersRound } from "lucide-react";
import api from "../../api";
import { FieldRow, Group, PrimaryButton, SecondaryButton, Toggle } from "./SettingsPrimitives";

function emptySettings() {
  return { activeModelKey: null, activeModel: null, models: [], autoIndexOnImport: false };
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 1024 * 1024 * 1024 ? 1 : 0)} MB`;
}

// Shown inside the group whose action failed, so it's in view next to the
// button that was clicked.
export function ErrorNote({ message }) {
  return (
    <div role="alert" className="mb-3 flex gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-rose-500">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{message}
    </div>
  );
}

function ModelRow({ model, active, busy, onActivate, onRemove, t }) {
  const unverified = model.license === "Unverified custom model";
  const builtIn = model.source === "bundled";
  return (
    <div className="flex items-center gap-3 border-b border-border/50 py-3 last:border-b-0">
      <div className={[
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
        active ? "bg-[var(--fill-3)] text-text" : "bg-[var(--fill-2)] text-muted2",
      ].join(" ")}
      >
        <Cpu className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12px] font-medium text-text">{model.name}</span>
          {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-label={t("people.active")} />}
          {!model.available && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-400" aria-label={t("people.modelMissing")} />}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-muted2">
          {builtIn && `${t("people.builtIn")} · `}
          {t("people.modelMeta", { version: model.version || "—", size: formatSize(model.sizeBytes), dimensions: model.embeddingDimensions || "—" })}
        </div>
        {unverified && <div className="mt-0.5 text-[10px] text-warn">{t("people.unverified")}</div>}
      </div>
      {!active && model.available && (
        <SecondaryButton disabled={busy} onClick={() => onActivate(model.key)}>{t("people.useModel")}</SecondaryButton>
      )}
      {!active && !builtIn && model.source !== "download" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onRemove(model.key)}
          className="rounded p-1 text-muted2 transition-colors hover:bg-hover hover:text-red-400 disabled:opacity-40"
          title={t("people.removeModel")}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function ModelStatus({ settings, pet = false }) {
  const { t } = useTranslation("settings");
  const { activeModel, builtInNeedsMacOS } = settings;
  if (!activeModel) {
    return (
      <div className="py-3 text-[11px] text-muted2">
        {builtInNeedsMacOS
          ? t(pet ? "people.petBuiltInNeedsMacOS" : "people.builtInNeedsMacOS", { version: builtInNeedsMacOS })
          : t(pet ? (settings.enabled ? "models.restorePets" : "people.petNoModel") : "people.noModel")}
      </div>
    );
  }
  const Icon = pet ? PawPrint : UsersRound;
  return (
    <div className="flex items-center gap-2 py-3">
      <Icon className="h-4 w-4 shrink-0 text-muted" />
      <span className="flex-1 text-[11px] text-muted">
        {t(activeModel.source === "bundled" ? "people.builtInModelHint" : activeModel.source === "download" ? "models.downloaded" : "people.activeModelHint", { size: formatSize(activeModel.sizeBytes) })}
      </span>
      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">{t("people.ready")}</span>
    </div>
  );
}

export function ModelOptions({ settings, busy, perform, pet = false }) {
  const { t } = useTranslation("settings");
  const install = pet ? "petInstall" : "install";
  return (
    <>
      <FieldRow label={t("people.installModel")} hint={t(pet ? "people.petInstallModelHint" : "people.installModelHint")}>
        <SecondaryButton disabled={!!busy} onClick={() => perform(install, () => pet ? api.pickPetModel() : api.pickPeopleModel())}>
          <span className="inline-flex items-center gap-1.5">
            {busy === install ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
            {busy === install ? t("people.validating") : t("people.chooseModel")}
          </span>
        </SecondaryButton>
      </FieldRow>
      {settings.models?.length > 0 && (
        <>
          <h3 className="pt-3 text-[12px] font-medium text-text">{t(pet ? "people.installedPetModels" : "people.installedModels")}</h3>
          {settings.models.map((entry) => (
            <ModelRow
              key={entry.key}
              model={entry}
              active={entry.key === settings.activeModelKey}
              busy={!!busy}
              onActivate={(key) => perform(pet ? "petActivate" : "activate", () => pet ? api.setActivePetModel(key) : api.setActivePeopleModel(key))}
              onRemove={(key) => perform(pet ? "petRemove" : "remove", () => pet ? api.removePetModel(key) : api.removePeopleModel(key))}
              t={t}
            />
          ))}
        </>
      )}
    </>
  );
}

export function usePeopleSettings(enabled = true) {
  const [settings, setSettings] = useState(null);
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const [nextSettings, nextJob] = await Promise.all([
      api.getPeopleSettings(),
      api.getPeopleIndexStatus(),
    ]);
    if (request !== generation.current) return;
    setSettings(nextSettings || emptySettings());
    setJob(nextJob || null);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    refresh().catch((reason) => { if (!cancelled) setError({ scope: "model", message: reason?.message || String(reason) }); });
    const changed = () => { void refresh().catch(() => {}); };
    window.addEventListener("pet-model:changed", changed);
    return () => {
      cancelled = true;
      window.removeEventListener("pet-model:changed", changed);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!job?.active) return undefined;
    const timer = window.setInterval(() => {
      api.getPeopleIndexStatus().then(setJob).catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [job?.active]);

  const perform = useCallback(async (name, action) => {
    if (busy) return;
    setBusy(name);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (reason) {
      setError({ scope: name === "index" ? "index" : name.startsWith("pet") ? "pets" : "model", message: reason?.message || String(reason) });
    } finally {
      setBusy(null);
    }
  }, [busy, refresh]);

  return { settings, job, error, busy, perform, refresh };
}

export default function PeopleSettings({ onModels }) {
  const { t } = useTranslation("settings");
  const { settings, job, error, busy, perform } = usePeopleSettings();
  if (!settings) return error ? <ErrorNote message={error.message} /> : <div className="text-[12px] text-muted">{t("people.loading")}</div>;

  const model = settings.activeModel;
  const pets = settings.pets || null;
  const indexing = !!job?.active;
  const progress = Math.round(Math.max(0, Math.min(1, Number(job?.progress || 0))) * 100);

  return (
    <div>
      <div className="settings-actions mb-3 flex items-center justify-between gap-4">
        <span className="text-[11px] text-muted">{t("people.privacy")}</span>
        <SecondaryButton icon={Cpu} className="shrink-0" onClick={onModels}>{t("models.manage")}</SecondaryButton>
      </div>
      <Group title={t("people.modelTitle")}>
        <ModelStatus settings={settings} />
        <FieldRow label={t("people.autoIndexOnImport")} hint={t("people.autoIndexOnImportHint")}>
          <Toggle on={settings.autoIndexOnImport} disabled={!model?.available} onChange={(value) => perform("autoIndex", () => api.setPeopleAutoIndexOnImport(value))} />
        </FieldRow>
        {error?.scope === "model" && <ErrorNote message={error.message} />}
      </Group>

      {pets && (
        <Group title={t("people.petsTitle")}>
          <FieldRow label={t("people.petsEnabled")} hint={t("people.petsEnabledHint")}>
            <Toggle on={pets.enabled} disabled={!!busy || (!pets.enabled && !pets.activeModel)} onChange={(value) => perform("petsEnabled", () => api.setPetsEnabled(value))} />
          </FieldRow>
          <ModelStatus settings={pets} pet />
          {error?.scope === "pets" && <ErrorNote message={error.message} />}
        </Group>
      )}

      <Group title={t("people.indexTitle")} subtitle={t("people.indexSubtitle")} scope={t("scope.catalog")}>
        {indexing ? (
          <div className="py-3">
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="min-w-0 truncate text-text">{job.pausedForImport ? t("people.waitingForImport") : job.paused ? t("people.paused") : t("people.indexing")}</span>
              <span className="shrink-0 tabular-nums text-muted2">{progress}%</span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-app">
              <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : (
          <FieldRow label={t("people.analyzeLibrary")} hint={t("people.analyzeLibraryHint")}>
            <PrimaryButton disabled={!model?.available || !!busy} onClick={() => perform("index", async () => {
              const started = await api.startPeopleIndex({ priority: 5 });
              window.dispatchEvent(new CustomEvent("people-index:started", { detail: started }));
            })}>
              <span className="inline-flex items-center gap-1.5"><Play className="h-3.5 w-3.5" />{t("people.startIndex")}</span>
            </PrimaryButton>
          </FieldRow>
        )}
        {error?.scope === "index" && <ErrorNote message={error.message} />}
      </Group>
    </div>
  );
}
