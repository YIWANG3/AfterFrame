import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Layers, PawPrint, ScanText, UsersRound } from "lucide-react";
import api from "../../api";
import { useDepthModel } from "../editor/state/useDepthModel";
import { ErrorNote, ModelOptions, formatSize, usePeopleSettings } from "./PeopleSettings";
import SemanticSettings from "./SemanticSettings";
import { ConfirmAction, ModelItem, TransferButton } from "./ModelItem";
import { Group, SecondaryButton } from "./SettingsPrimitives";

function Source({ custom = false, system = false }) {
  const { t } = useTranslation("settings");
  return <span className="text-[11px] text-muted">{t(custom ? "models.custom" : system ? "models.system" : "people.builtIn")}</span>;
}

function DepthModel() {
  const { t } = useTranslation("settings");
  const [error, setError] = useState("");
  const { depthModel, pickDepthModel, resetDepthModel } = useDepthModel({ onError: setError });
  const custom = depthModel?.isCustom;
  return (
    <ModelItem id="depth-model" title={t("models.depth")} icon={Layers} action={depthModel?.available && <Source custom={custom} />}
      hint={!depthModel ? t("models.loading") : !depthModel.available ? t("people.modelMissing")
        : custom ? depthModel.name : t("models.depthName")}>
      <div className="flex flex-wrap gap-2 py-1">
        <SecondaryButton onClick={() => { setError(""); void pickDepthModel(); }}>{t("models.chooseDepth")}</SecondaryButton>
        {custom && <SecondaryButton onClick={() => { setError(""); void resetDepthModel(); }}>{t("models.reset")}</SecondaryButton>}
      </div>
      {error && <ErrorNote message={error} />}
    </ModelItem>
  );
}

function FaceModel({ people }) {
  const { t } = useTranslation("settings");
  const { settings, busy, perform, error } = people;
  const model = settings?.activeModel;
  const hint = model ? model.name + " · " + formatSize(model.sizeBytes) : t("people.modelMissing");
  return (
    <>
      <ModelItem id="face-model" title={t("people.modelTitle")} hint={settings ? hint : t("models.loading")} icon={UsersRound}
        action={model && <Source custom={model.source !== "bundled"} />}>
        {settings && <ModelOptions settings={settings} busy={busy} perform={perform} />}
      </ModelItem>
      {error?.scope === "model" && <ErrorNote message={error.message} />}
    </>
  );
}

function PetModel({ people, onPeople }) {
  const { t } = useTranslation("settings");
  const { settings, busy, perform, refresh, error, job } = people;
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const pets = settings?.pets;
  const download = pets?.download;
  const transferring = download?.progress != null;
  useEffect(() => {
    if (!pending && !transferring) return undefined;
    const timer = setInterval(() => refresh().catch(() => {}), 750);
    return () => clearInterval(timer);
  }, [pending, transferring, refresh]);

  if (!pets) return null;
  const active = pets.activeModel;
  const inUse = download?.installed && pets.enabled && active?.key === download.key;
  const blocked = !!busy || pending || (download?.present && (job?.active || inUse));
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
      setFailure(err.spaceError ? err.message : t(action === "remove" ? "semantic.error" : "models.petError"));
    } finally {
      window.dispatchEvent(new Event("pet-model:changed"));
      if (action !== "cancel") setPending(false);
    }
  }

  let hint = active ? active.name + " · " + formatSize(active.sizeBytes) : t("people.modelMissing");
  if (download) {
    hint = t(download.installed ? "models.petInstalled" : download.present ? "semantic.incomplete" : "models.petName",
      { size: Math.round(download.bytes / 1e6) });
  }

  return (
    <>
      <ModelItem id="pet-model" icon={PawPrint} title={t("people.petsTitle")} hint={hint}
        action={download ? <TransferButton progress={download.progress} present={download.present} disabled={blocked} onAction={run} />
          : active && <Source custom={active.source !== "bundled"} />}>
        {download && !download.present && (
          <div className="flex items-center gap-3 py-2">
            <div className="flex-1 text-[11px] text-muted2">
              <p>{t("models.petSource")}</p>
              <button type="button" className="text-accent hover:underline" disabled={pending} onClick={() => run("source")}>
                {t("models.archive")}
              </button>
            </div>
            <SecondaryButton disabled={pending || transferring} onClick={() => run("import")}>{t("models.importPet")}</SecondaryButton>
          </div>
        )}
        <ModelOptions settings={pets} busy={busy || pending || transferring} perform={perform} pet />
      </ModelItem>
      {(active || pets.enabled) && (
        <div className="flex items-center justify-between gap-2 py-2 pl-11 text-[11px] text-muted">
          <span>{!active ? t("models.restorePets") : inUse ? t("models.disablePet") :
            t(pets.enabled ? "models.petOn" : "models.petOff", { name: active.name })}</span>
          <SecondaryButton onClick={onPeople}>{t("tabs.people")}</SecondaryButton>
        </div>
      )}
      {confirm && <ConfirmAction message={t("models.removePet")} disabled={blocked} onCancel={() => setConfirm(false)} onConfirm={() => run("remove")} />}
      {failure && <ErrorNote message={failure} />}
      {error?.scope === "pets" && <ErrorNote message={error.message} />}
    </>
  );
}

export default function ModelSettings({ catalogPath, onPeople }) {
  const { t } = useTranslation("settings");
  const showPeople = api.can("people") && api.has("getPeopleSettings");
  const people = usePeopleSettings(showPeople);
  return (
    <div>
      <Group title={t("models.optional")} subtitle={t("models.privacy")}>
        <SemanticSettings key={catalogPath} catalogPath={catalogPath} />
        {showPeople && <PetModel people={people} onPeople={onPeople} />}
      </Group>
      <Group title={t("models.basic")}>
        {showPeople && <FaceModel people={people} />}
        {api.can("depth") && api.has("getDepthModel") && <DepthModel />}
        {api.platform === "darwin" && <ModelItem id="vision-model" icon={ScanText} title={t("models.vision")} hint={t("models.visionName")} action={<Source system />} />}
        {api.platform === "win32" && <ModelItem id="ocr-model" icon={ScanText} title={t("models.ocr")} hint={t("models.rapid")} action={<Source />} />}
      </Group>
    </div>
  );
}
