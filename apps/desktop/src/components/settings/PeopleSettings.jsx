import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, Cpu, FolderPlus, LoaderCircle, PawPrint, Play, Trash2, UsersRound } from "lucide-react";
import api from "../../api";
import { LOCKED_HINT_KEY } from "../DesktopOnly";
import { RunButton, RunError, RunLine, RunRow, useAnalysisRun, useRedo } from "./AnalysisRun";
import { ConfirmAction, ModelItem, ModelSource, TransferButton } from "./ModelItem";
import { FieldRow, Group, SecondaryButton, Toggle } from "./SettingsPrimitives";

function emptySettings() {
  return { activeModelKey: null, activeModel: null, models: [], autoIndexOnImport: false };
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 1024 * 1024 * 1024 ? 1 : 0)} MB`;
}

// Shown inside the group whose action failed, so it's in view next to the
// button that was clicked.
export function ErrorNote({ message }) {
  return (
    <div role="alert" className="mb-3 flex gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-rose-500">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{message}
    </div>
  );
}

function ModelRow({ model, active, busy, onActivate, onRemove, transfer, t }) {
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
          {active && <Check className="h-4 w-4 shrink-0 text-accent" aria-label={t("people.active")} />}
          {!model.available && <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-label={t("people.modelMissing")} />}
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
      {model.source === "download" && transfer}
      {!active && !builtIn && model.source !== "download" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onRemove(model.key)}
          className="rounded p-1 text-muted2 transition-colors hover:bg-hover hover:text-red-400 disabled:opacity-40"
          title={t("people.removeModel")}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

// Which other models there are to pick from. The one built in or downloaded,
// alone and in use, is the row these options open from: not listed again.
function hasModelChoice({ models = [], activeModelKey }) {
  return models.length > 1 || models.some((entry) => entry.key !== activeModelKey || !["bundled", "download"].includes(entry.source));
}

// `transfer`: the downloaded model's own button, for its row in the list.
function ModelOptions({ settings, busy, perform, transfer, pet = false }) {
  const { t } = useTranslation("settings");
  const install = pet ? "petInstall" : "install";
  return (
    <>
      <FieldRow label={t("people.installModel")} hint={t(pet ? "people.petInstallModelHint" : "people.installModelHint")}>
        <SecondaryButton disabled={!!busy} onClick={() => perform(install, () => pet ? api.pickPetModel() : api.pickPeopleModel())}>
          <span className="inline-flex items-center gap-1.5">
            {busy === install ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
            {busy === install ? t("people.validating") : t("people.chooseModel")}
          </span>
        </SecondaryButton>
      </FieldRow>
      {hasModelChoice(settings) && (
        <>
          <h3 className="pt-3 text-[12px] font-medium text-text">{t(pet ? "people.installedPetModels" : "people.installedModels")}</h3>
          {settings.models.map((entry) => (
            <ModelRow
              key={entry.key}
              model={entry}
              active={entry.key === settings.activeModelKey}
              busy={!!busy}
              transfer={transfer}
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

function usePeopleSettings(enabled) {
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const nextSettings = await api.getPeopleSettings();
    if (request === generation.current) setSettings(nextSettings || emptySettings());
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

  const perform = useCallback(async (name, action) => {
    if (busy) return;
    setBusy(name);
    setError(null);
    try {
      await action();
      await refresh();
      // Another model, or pets on or off: other photos are done.
      window.dispatchEvent(new Event("analysis:changed"));
    } catch (reason) {
      setError({ scope: name.startsWith("pet") ? "pets" : "model", message: reason?.message || String(reason) });
    } finally {
      setBusy(null);
    }
  }, [busy, refresh]);

  return { settings, error, busy, perform, refresh };
}

function FaceModel({ people }) {
  const { t } = useTranslation("settings");
  const { settings, busy, perform, error } = people;
  const model = settings?.activeModel;
  const hint = model ? model.name + " · " + formatSize(model.sizeBytes) : settings?.builtInNeedsMacOS
    ? t("people.builtInNeedsMacOS", { version: settings.builtInNeedsMacOS }) : t("people.modelMissing");
  return (
    <>
      <ModelItem id="face-model" title={t("models.faces")} hint={settings ? hint : t(error ? "semantic.statusError" : "models.loading")} icon={UsersRound}
        action={model && <ModelSource custom={model.source !== "bundled"} />}>
        {settings && <ModelOptions settings={settings} busy={busy} perform={perform} />}
      </ModelItem>
      {error?.scope === "model" && <ErrorNote message={error.message} />}
    </>
  );
}

// The switch and the model it needs are one row: with no model the row offers
// the download, with one it is a switch, and the model's own file (where it
// came from, removing it, using another) is in the details.
function PetModel({ people, analyzing }) {
  const { t } = useTranslation("settings");
  const { settings, busy, perform, refresh, error } = people;
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const pets = settings?.pets;
  const download = pets?.download;
  const transferring = download?.progress != null;
  const workerBusy = !!download?.inUse;
  useEffect(() => {
    if (!pending && !transferring && !workerBusy) return undefined;
    const timer = setInterval(() => refresh().catch(() => {}), 750);
    return () => clearInterval(timer);
  }, [pending, transferring, workerBusy, refresh]);

  if (!pets) return <ModelItem id="pet-model-loading" icon={PawPrint} title={t("models.pets")}
    hint={t(error ? "semantic.statusError" : "models.loading")} />;
  const active = pets.activeModel;
  const inUse = download?.installed && pets.enabled && active?.key === download.key;
  const blocked = !!busy || pending || (download?.present && (analyzing || workerBusy || inUse));
  async function run(action) {
    if (action === "remove" && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    setFailure("");
    if (action !== "cancel") setPending(true);
    try {
      await api.petModelAction(action);
    } catch (err) {
      setFailure(err.spaceError ? err.message : t(["import", "download"].includes(action) ? "models.petError" : "semantic.error"));
    } finally {
      window.dispatchEvent(new Event("pet-model:changed"));
      if (action !== "cancel") setPending(false);
    }
  }

  let hint = active ? active.name + " · " + formatSize(active.sizeBytes) : t("people.modelMissing");
  if (!active && pets.builtInNeedsMacOS) {
    hint = t("people.petBuiltInNeedsMacOS", { version: pets.builtInNeedsMacOS });
  } else if (!active && pets.enabled) {
    hint = t("models.restorePets");
  } else if (!active && download) {
    hint = t(download.present ? "semantic.incomplete" : "models.petName", { size: Math.round(download.bytes / 1e6) });
  }
  const transfer = download && <TransferButton progress={download.progress} present={download.present} disabled={blocked} onAction={run} />;
  const needsModel = !active || transferring;

  return (
    <div className="border-b border-border/50 last:border-b-0">
      <ModelItem id="pet-model" icon={PawPrint} title={t("models.pets")} hint={hint}
        action={(
          <>
            {needsModel && transfer}
            {(active || pets.enabled) && (
              <Toggle label={t("models.pets")} on={pets.enabled} disabled={!!busy || (!pets.enabled && !active)}
                onChange={(value) => perform("petsEnabled", () => api.setPetsEnabled(value))} />
            )}
          </>
        )}>
        {!needsModel && download && !(download.present && hasModelChoice(pets)) && (
          <FieldRow label={t(download.present ? "models.petInstalled" : "models.petName", { size: Math.round(download.bytes / 1e6) })}
            hint={inUse ? t("models.disablePet") : undefined}>
            {transfer}
          </FieldRow>
        )}
        {download && !download.present && (
          <div className="flex items-center gap-3 py-2">
            <div className="flex-1 text-[11px] text-muted2">
              <p>{t("models.petSource")}</p>
              <button type="button" className="text-accent hover:underline" disabled={pending || transferring} onClick={() => run("source")}>
                {t("models.archive")}
              </button>
            </div>
            <SecondaryButton disabled={pending || transferring} onClick={() => run("import")}>{t("models.importPet")}</SecondaryButton>
          </div>
        )}
        <ModelOptions settings={pets} busy={busy || pending || transferring} perform={perform} transfer={!needsModel && transfer} pet />
      </ModelItem>
      {confirm && <ConfirmAction message={t("models.removePet")} disabled={blocked} onCancel={() => setConfirm(false)} onConfirm={() => run("remove")} />}
      {failure && <ErrorNote message={failure} />}
      {error?.scope === "pets" && <ErrorNote message={error.message} />}
    </div>
  );
}

function PeopleIndex({ settings, count, refresh }) {
  const { t } = useTranslation("settings");
  const ready = !!settings?.activeModel?.available;
  const run = useAnalysisRun({ count, jobType: "people_index", refresh, start: ({ force }) => api.startPeopleIndex({ priority: 5, force }) });
  const redo = useRedo(run, t("analysis.redoPeople"));
  return (
    <RunRow id="people-analysis" label={t("people.analyzeLibrary")} hint={ready && <RunLine run={run} />} progress={run.progress}
      action={ready ? <>{redo.button}<RunButton run={run} /></> : <SecondaryButton icon={Play} disabled>{t("analysis.action.start")}</SecondaryButton>}>
      {ready && redo.confirm}
      <RunError run={run} />
    </RunRow>
  );
}

// People & Pets on Settings ▸ Photo Analysis. A desktop build without
// recognition (Windows, the macOS 12 builds) keeps the group and says what it
// needs; on the web the whole tab already says so (DesktopOnlyPane).
export default function PeopleSettings({ count, refreshCount }) {
  const { t } = useTranslation("settings");
  const supported = api.can("people") && api.has("getPeopleSettings");
  const people = usePeopleSettings(supported);
  const { settings, busy, perform } = people;
  if (!supported) {
    return api.capabilities.web ? null : (
      <Group title={t("people.title")}>
        <p className="pb-3 text-[11px] text-muted2">{t(LOCKED_HINT_KEY, { ns: "common" })}</p>
      </Group>
    );
  }
  return (
    <Group title={t("people.title")}>
      <FaceModel people={people} />
      <PetModel people={people} analyzing={!!count?.job?.active} />
      <FieldRow label={t("people.autoIndexOnImport")}>
        <Toggle label={t("people.autoIndexOnImport")} on={!!settings?.autoIndexOnImport} disabled={!!busy || !settings?.activeModel?.available}
          onChange={(value) => perform("autoIndex", () => api.setPeopleAutoIndexOnImport(value))} />
      </FieldRow>
      <PeopleIndex settings={settings} count={count} refresh={refreshCount} />
    </Group>
  );
}
