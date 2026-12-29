import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Layers, ScanText } from "lucide-react";
import api from "../../api";
import { useDepthModel } from "../editor/state/useDepthModel";
import ColorSettings from "./ColorSettings";
import { ModelItem, ModelSource } from "./ModelItem";
import PeopleSettings, { ErrorNote } from "./PeopleSettings";
import SemanticSettings from "./SemanticSettings";
import { Group, SecondaryButton } from "./SettingsPrimitives";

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

// Everything this computer works out about the photos by itself, one group
// per thing it is for. A model is a detail of the feature that needs it: it
// sits with that feature's switch and its index, never on a page of its own.
// What is sent to a service is on AI Annotation and AI Repaint.
export default function AnalysisSettings({ catalogPath }) {
  const { t } = useTranslation("settings");
  return (
    <div>
      <p className="mb-3 text-[11px] text-muted">{t("analysis.privacy")}</p>
      <PeopleSettings />
      <Group title={t("analysis.search")}>
        <SemanticSettings key={catalogPath} catalogPath={catalogPath} />
        {api.platform === "darwin" && <ModelItem id="vision-model" icon={ScanText} title={t("models.vision")} hint={t("models.visionName")} action={<ModelSource system />} />}
        {api.platform === "win32" && <ModelItem id="ocr-model" icon={ScanText} title={t("models.ocr")} hint={t("models.rapid")} action={<ModelSource />} />}
      </Group>
      {api.can("colors") && <ColorSettings />}
      {api.can("depth") && api.has("getDepthModel") && (
        <Group title={t("analysis.editing")}><DepthModel /></Group>
      )}
    </div>
  );
}
