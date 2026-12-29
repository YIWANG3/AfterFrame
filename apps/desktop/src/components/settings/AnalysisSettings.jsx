import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Layers, ScanText } from "lucide-react";
import api from "../../api";
import useAnalysisStatus from "../../hooks/useAnalysisStatus";
import { useDepthModel } from "../editor/state/useDepthModel";
import { RunBar, RunButton, RunError, RunLine, useAnalysisRun, useRedo } from "./AnalysisRun";
import ColorSettings from "./ColorSettings";
import { ModelItem, ModelSource } from "./ModelItem";
import PeopleSettings, { ErrorNote } from "./PeopleSettings";
import SemanticSettings from "./SemanticSettings";
import { FieldRow, Group, SecondaryButton, Toggle } from "./SettingsPrimitives";

function DepthModel() {
  const { t } = useTranslation("settings");
  const [error, setError] = useState("");
  const { depthModel, pickDepthModel, resetDepthModel } = useDepthModel({ onError: setError });
  const custom = depthModel?.isCustom;
  return (
    <ModelItem id="depth-model" title={t("models.depth")} icon={Layers} action={depthModel?.available && <ModelSource custom={custom} />}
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

// An analysis whose model comes with the app: one row, with how far it is and
// its button in view, and the model and doing it all again in the details.
function AnalysisItem({ id, icon, title, model, source, run, redoMessage, children }) {
  const { t } = useTranslation("settings");
  const redo = useRedo(run, redoMessage);
  return (
    <div className="border-b border-border/50 last:border-b-0">
      <ModelItem id={id} icon={icon} title={title} hint={<RunLine run={run} />} action={<RunButton run={run} />}
        below={<RunBar progress={run.progress} label={title} />}>
        {children}
        <FieldRow label={model ? t("analysis.model") : t("analysis.all")} hint={model}>
          {source}
          {redo.button}
        </FieldRow>
        {redo.confirm}
      </ModelItem>
      <RunError run={run} />
    </div>
  );
}

function TextAnalysis({ status, refresh }) {
  const { t } = useTranslation("settings");
  const run = useAnalysisRun({
    count: status?.text, jobType: "local_ocr", refresh,
    start: async ({ force }) => {
      const started = await api.startLocalOcr({ library: true, force });
      if (started?.busy) throw new Error(t("ocr.busy", { ns: "nav" }));
      return started;
    },
  });
  const mac = api.platform === "darwin";
  return (
    <AnalysisItem id="text-analysis" icon={ScanText} title={t("models.ocr")} run={run} redoMessage={t("analysis.redoText")}
      model={t(mac ? "models.visionName" : "models.rapid")} source={<ModelSource system={mac} />}>
      <FieldRow label={t("analysis.autoText")}>
        <Toggle label={t("analysis.autoText")} on={!!status?.text.auto} disabled={!status}
          onChange={(on) => api.setTextAutoOnImport(on).then(refresh)} />
      </FieldRow>
    </AnalysisItem>
  );
}

function LookalikeAnalysis({ status, refresh }) {
  const { t } = useTranslation("settings");
  const run = useAnalysisRun({
    count: status?.visual, jobType: "visual", refresh, start: ({ force }) => api.startVisualAnalysis({ force }),
  });
  const mac = api.platform === "darwin";
  return (
    <AnalysisItem id="lookalike-analysis" icon={Copy} title={t("analysis.lookalikes")} run={run} redoMessage={t("analysis.redoLookalikes")}
      model={mac && t("models.visionName")} source={mac && <ModelSource system />} />
  );
}

// Everything this computer works out about the photos by itself, one group
// per thing it is for. A model is a detail of the feature that needs it: it
// sits with that feature's switch and its index, never on a page of its own.
// What is sent to a service is on AI Annotation and AI Repaint.
export default function AnalysisSettings({ catalogPath }) {
  const { t } = useTranslation("settings");
  const analysis = useAnalysisStatus(catalogPath);
  const { refresh } = analysis;
  const status = analysis.status?.failed ? null : analysis.status;
  const reads = ["darwin", "win32"].includes(api.platform);
  return (
    <div>
      <p className="mb-3 text-[11px] text-muted">{t("analysis.privacy")}</p>
      {analysis.status?.failed && (
        <FieldRow label={t("analysis.statusError")}><SecondaryButton onClick={refresh}>{t("semantic.retry")}</SecondaryButton></FieldRow>
      )}
      <PeopleSettings key={"people:" + catalogPath} count={status?.people} refreshCount={refresh} />
      <Group title={t("analysis.search")}>
        <SemanticSettings key={catalogPath} catalogPath={catalogPath} />
        {catalogPath && api.has("getAnalysisStatus") && (
          <>
            {reads && <TextAnalysis key={"text:" + catalogPath} status={status} refresh={refresh} />}
            <LookalikeAnalysis key={"lookalikes:" + catalogPath} status={status} refresh={refresh} />
          </>
        )}
      </Group>
      {api.can("colors") && <ColorSettings />}
      {api.can("depth") && api.has("getDepthModel") && (
        <Group title={t("analysis.editing")}><DepthModel /></Group>
      )}
    </div>
  );
}
