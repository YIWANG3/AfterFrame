import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Layers, ScanText } from "lucide-react";
import api from "../../api";
import useAnalysisStatus from "../../hooks/useAnalysisStatus";
import { canPickDepthModel, useDepthModel } from "../editor/state/useDepthModel";
import AnalysisRow, { FileLine, RowButton, RowSwitch, Status } from "./AnalysisRow";
import { RunRow, useAnalysisRun } from "./AnalysisRun";
import ColorSettings from "./ColorSettings";
import PeopleSettings from "./PeopleSettings";
import SemanticSettings from "./SemanticSettings";
import { ErrorNote, FieldRow, Group } from "./SettingsPrimitives";

function DepthModel() {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const [error, setError] = useState("");
  const { depthModel, pickDepthModel, resetDepthModel } = useDepthModel({ onError: setError });
  const act = (action) => { setError(""); void action(); };
  const custom = depthModel?.isCustom;
  const usable = depthModel?.available;
  return (
    <AnalysisRow id="depth-model" icon={Layers} feature="depth"
      status={!usable && <Status>{t(depthModel ? "file.missing" : "loading")}</Status>}
      files={depthModel && (
        <FileLine note={custom ? t("file.mine") + " · " + depthModel.name : usable && t("file.own")}>
          {custom && <RowButton small onClick={() => act(resetDepthModel)}>{t("file.back")}</RowButton>}
          {canPickDepthModel() && <RowButton small onClick={() => act(pickDepthModel)}>{t("file.change")}</RowButton>}
        </FileLine>
      )}>
      {error && <ErrorNote message={error} />}
    </AnalysisRow>
  );
}

function TextAnalysis({ status, refresh }) {
  const { t } = useTranslation("nav");
  const run = useAnalysisRun({
    count: status?.text, jobType: "local_ocr", refresh,
    start: async ({ force }) => {
      const started = await api.startLocalOcr({ library: true, force });
      if (started?.busy) throw new Error(t("ocr.busy"));
      return started;
    },
  });
  return (
    <RunRow id="text-analysis" icon={ScanText} feature="text" run={run}>
      <RowSwitch feature="text" word="auto" on={!!status?.text.auto} disabled={!status}
        onChange={(on) => api.setTextAutoOnImport(on).then(refresh)} />
    </RunRow>
  );
}

// These have no switch: what is new is compared whenever the catalog opens.
function LookalikeAnalysis({ status, refresh }) {
  const { t } = useTranslation("settings");
  const run = useAnalysisRun({
    count: status?.visual, jobType: "visual", refresh, start: ({ force }) => api.startVisualAnalysis({ force }),
  });
  return (
    <RunRow id="lookalike-analysis" icon={Copy} feature="lookalikes" run={run}>
      <span className="text-[11px] text-muted2">{t("analysis.always")}</span>
    </RunRow>
  );
}

// Everything this computer works out about the photos by itself, by what it is
// for. A model is a detail of the feature that needs it: what there is to do
// with it is in that feature's row, in view, and never on a page of its own.
// What is sent to a service is on AI Annotation and AI Repaint.
export default function AnalysisSettings({ catalogPath }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const analysis = useAnalysisStatus(catalogPath);
  const { refresh } = analysis;
  const status = analysis.status?.failed ? null : analysis.status;
  const reads = ["darwin", "win32"].includes(api.platform);
  return (
    <Group>
      <p className="pb-1 pt-3 text-[11px] text-muted2">{t("note")}</p>
      {analysis.status?.failed && (
        <FieldRow label={t("statusError")}><RowButton onClick={refresh}>{t("action.retry")}</RowButton></FieldRow>
      )}
      <PeopleSettings key={"people:" + catalogPath} count={status?.people} refreshCount={refresh} />
      <SemanticSettings key={catalogPath} catalogPath={catalogPath} />
      {catalogPath && api.has("getAnalysisStatus") && (
        <>
          {reads && <TextAnalysis key={"text:" + catalogPath} status={status} refresh={refresh} />}
          <LookalikeAnalysis key={"lookalikes:" + catalogPath} status={status} refresh={refresh} />
        </>
      )}
      {api.can("colors") && <ColorSettings key={"colors:" + catalogPath} />}
      {api.can("depth") && api.has("getDepthModel") && <DepthModel />}
    </Group>
  );
}
