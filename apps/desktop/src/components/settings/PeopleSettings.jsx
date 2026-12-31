import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoaderCircle, PawPrint, Play, Trash2, UsersRound } from "lucide-react";
import api from "../../api";
import { formatBytes, formatDownload } from "../../utils/format";
import { LOCKED_HINT_KEY } from "../DesktopOnly";
import AnalysisRow, { ConfirmAction, DownloadBar, DownloadButton, DownloadStatus, FileLine, RowButton, RowSwitch, Status } from "./AnalysisRow";
import { RunBar, RunButton, RunStatus, useAnalysisRun, useRedo } from "./AnalysisRun";
import { ErrorNote } from "./SettingsPrimitives";

function emptySettings() {
  return { activeModelKey: null, activeModel: null, models: [], autoIndexOnImport: false };
}

// "Comes with the app · 125 MB", "Your own · Studio · 60 MB"
// `download`: the size its download says, which is what it is said to take: the
// folder comes out a megabyte larger.
function modelNote(model, t, download) {
  const size = formatBytes(model.sizeBytes, { wholeMB: true });
  if (model.source === "bundled") return [t("file.own"), size].filter(Boolean).join(" · ");
  if (model.source === "download") return t("file.uses", { size: download ? formatDownload(download) : size });
  return [t("file.mine"), model.name, size].filter(Boolean).join(" · ");
}
const unverified = (model) => model.license === "Unverified custom model";

// The model in use with what there is to do with it, then a line for each other
// one there is. `before` and `children`: more small buttons for the one in use;
// `official`: the buttons of the one AfterFrame offers for download, which
// another is used instead of.
function ModelFiles({ settings, busy, perform, pet = false, official, before, children }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const { activeModel: active, models = [], activeModelKey } = settings;
  const [install, activate, remove] = pet ? ["petInstall", "petActivate", "petRemove"] : ["install", "activate", "remove"];
  const use = (key) => perform(activate, () => (pet ? api.setActivePetModel(key) : api.setActivePeopleModel(key)));
  const others = models.filter((model) => model.key !== activeModelKey);
  const builtIn = others.find((model) => model.source === "bundled");
  return (
    <>
      <FileLine note={active && modelNote(active, t, settings.download?.bytes)} license={active && unverified(active)}>
        {active && builtIn && <RowButton small disabled={!!busy} onClick={() => use(builtIn.key)}>{t("file.back")}</RowButton>}
        {before}
        <RowButton small disabled={!!busy} onClick={() => perform(install, () => (pet ? api.pickPetModel() : api.pickPeopleModel()))}>
          {busy === install && <LoaderCircle aria-hidden="true" className="h-3 w-3 animate-spin" />}
          {t(busy === install ? "file.checking" : active || pet ? "file.change" : "file.import")}
        </RowButton>
        {children}
      </FileLine>
      {official && <FileLine note={t("file.official")}>{official}</FileLine>}
      {others.filter((model) => !["bundled", "download"].includes(model.source)).map((model) => (
        <FileLine key={model.key} note={modelNote(model, t) + (model.available ? "" : " · " + t("file.missing"))} license={unverified(model)}>
          {model.available && <RowButton small disabled={!!busy} onClick={() => use(model.key)}>{t("file.use")}</RowButton>}
          <RowButton small disabled={!!busy}
            onClick={() => perform(remove, () => (pet ? api.removePetModel(model.key) : api.removePeopleModel(model.key)))}>{t("file.remove")}</RowButton>
        </FileLine>
      ))}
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

function PeopleRow({ people, count, refresh }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const { settings, busy, perform, error } = people;
  const ready = !!settings?.activeModel?.available;
  const run = useAnalysisRun({ count, jobType: "people_index", refresh, start: ({ force }) => api.startPeopleIndex({ priority: 5, force }) });
  const redo = useRedo(run, t("sure.redoPeople"));
  const status = !settings ? <Status>{t(error ? "statusError" : "loading")}</Status>
    : ready ? <RunStatus run={run} />
      : <Status>{settings.builtInNeedsMacOS ? t("file.needsMacOS", { version: settings.builtInNeedsMacOS }) : t("file.missing")}</Status>;
  return (
    <AnalysisRow id="people-analysis" icon={UsersRound} feature="people" status={status}
      action={(
        <>
          {ready ? <RunButton run={run} /> : settings && <RowButton icon={Play} disabled>{t("action.start")}</RowButton>}
          <RowSwitch feature="people" word="auto" on={!!settings?.autoIndexOnImport} disabled={!!busy || !ready}
            onChange={(value) => perform("autoIndex", () => api.setPeopleAutoIndexOnImport(value))} />
        </>
      )}
      bar={ready && <RunBar progress={run.progress} label={t("people.name")} />}
      files={settings && <ModelFiles settings={settings} busy={busy} perform={perform}>{ready && redo.button}</ModelFiles>}>
      {ready && redo.confirm}
      {run.error && <ErrorNote message={run.error} />}
      {error?.scope === "model" && <ErrorNote message={error.message} />}
    </AnalysisRow>
  );
}

// Analyzed along with the people, by their switch. Its own turns looking for
// cats and dogs on or off; with no model the row offers the download instead.
function PetRow({ people, analyzing }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const { settings, busy, perform, refresh, error } = people;
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState("");
  const [cut, setCut] = useState(false);
  const [pending, setPending] = useState(false);
  const pets = settings?.pets;
  const download = pets?.download && { ...pets.download, failed: cut && !pending };
  const transferring = download?.progress != null;
  const workerBusy = !!download?.inUse;
  useEffect(() => {
    if (!pending && !transferring && !workerBusy) return undefined;
    const timer = setInterval(() => refresh().catch(() => {}), 750);
    return () => clearInterval(timer);
  }, [pending, transferring, workerBusy, refresh]);

  if (!pets) return <AnalysisRow id="pet-model-loading" icon={PawPrint} feature="pets" status={<Status>{t(error ? "statusError" : "loading")}</Status>} />;
  const active = pets.activeModel;
  const inUse = download?.installed && pets.enabled && active?.key === download.key;
  const blocked = !!busy || pending || (download?.present && (analyzing || workerBusy));
  async function run(action) {
    if (action === "remove" && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    setFailure("");
    setCut(false);
    if (action !== "cancel") setPending(true);
    try {
      await api.petModelAction(action);
    } catch (err) {
      if (action === "download" && !err.spaceError) setCut(true);
      else setFailure(err.spaceError ? err.message : t(action === "import" ? "error.importPets" : "error.other"));
    } finally {
      window.dispatchEvent(new Event("pet-model:changed"));
      if (action !== "cancel") setPending(false);
    }
  }

  const needsModel = !active || transferring;
  const incomplete = !active && download?.present && !transferring;
  let status = null;
  if (download && !download.present && (transferring || download.failed)) status = <DownloadStatus download={download} />;
  else if (!active) {
    const says = pets.builtInNeedsMacOS ? t("file.needsMacOS", { version: pets.builtInNeedsMacOS })
      : incomplete ? t("file.incomplete") : pets.enabled ? t("file.restorePets") : !download && t("file.missing");
    status = says && <Status>{says}</Status>;
  }
  const remove = <RowButton small disabled={blocked} onClick={() => run("remove")}>{t("file.remove")}</RowButton>;
  const source = <RowButton small disabled={pending} onClick={() => run("source")}>{t("file.source")}</RowButton>;
  const bring = <RowButton small disabled={pending || transferring} onClick={() => run("import")}>{t("file.import")}</RowButton>;
  const chosen = active && active.source !== "bundled" && active.source !== "download";
  const official = chosen && download && (
    download.installed ? (
      <>
        <RowButton small disabled={!!busy} onClick={() => perform("petActivate", () => api.setActivePetModel(download.key))}>{t("file.use")}</RowButton>
        {source}
        {remove}
      </>
    ) : !transferring && (download.present ? <>{source}{remove}</> : (
      <>
        <DownloadButton small download={download} disabled={blocked} onAction={run} />
        {source}
        {bring}
      </>
    ))
  );

  return (
    <AnalysisRow id="pet-model" icon={PawPrint} feature="pets" status={status} bar={download && <DownloadBar download={download} />}
      action={(
        <>
          {needsModel && download && (incomplete
            ? <RowButton icon={Trash2} disabled={blocked} onClick={() => run("remove")}>{t("file.remove")}</RowButton>
            : <DownloadButton download={download} disabled={blocked} onAction={run} />)}
          {(active || pets.enabled) && (
            <RowSwitch feature="pets" word="detect" on={pets.enabled} disabled={!!busy || (!pets.enabled && !active)}
              onChange={(value) => perform("petsEnabled", () => api.setPetsEnabled(value))} />
          )}
        </>
      )}
      files={(
        <ModelFiles settings={pets} busy={busy || (pending || transferring ? "transfer" : null)} perform={perform} pet official={official}
          before={!chosen && download && <>{source}{!active && !download.present && bring}</>}>
          {!chosen && download && active && remove}
        </ModelFiles>
      )}>
      {confirm && (inUse ? <p>{t("sure.turnOffPets")}</p> : (
        <ConfirmAction message={t("sure.removePets")} verb={t("file.remove")} disabled={blocked} onCancel={() => setConfirm(false)} onConfirm={() => run("remove")} />
      ))}
      {failure && <ErrorNote message={failure} />}
      {error?.scope === "pets" && <ErrorNote message={error.message} />}
    </AnalysisRow>
  );
}

// People, and cats and dogs. A desktop build without recognition (Windows, the
// macOS 12 builds) keeps the rows and says what they need; on the web the whole
// tab already says so (DesktopOnlyPane).
export default function PeopleSettings({ count, refreshCount }) {
  const { t } = useTranslation("common");
  const supported = api.can("people") && api.has("getPeopleSettings");
  const people = usePeopleSettings(supported);
  if (!supported) {
    if (api.capabilities.web) return null;
    const needs = <Status>{t(LOCKED_HINT_KEY)}</Status>;
    return (
      <>
        <AnalysisRow id="people-locked" icon={UsersRound} feature="people" status={needs} />
        <AnalysisRow id="pets-locked" icon={PawPrint} feature="pets" status={needs} />
      </>
    );
  }
  return (
    <>
      <PeopleRow people={people} count={count} refresh={refreshCount} />
      <PetRow people={people} analyzing={!!count?.job?.active} />
    </>
  );
}
