import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, Trash2 } from "lucide-react";
import api from "../../api";
import { baseName } from "../../utils/format";
import { Group, FieldRow, SecondaryButton, IconActionButton } from "./SettingsPrimitives";

const AWAY = { offline: "library.rawSourceOffline", missing: "library.rawSourceMissing" };

// Settings › Library: the folders RAWs are matched from, added with Add RAW
// Sources, and the way to take one away (docs/raw-source-management.md).
// `revision` changes when the library does: an import's end, an unlink.
export default function RawSourcesGroup({ revision, onAdd, onRemove }) {
  const { t } = useTranslation("settings");
  const [sources, setSources] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    const next = await Promise.resolve(api.rawSources()).catch(() => null);
    if (next) setSources(next);
  }, []);
  useEffect(() => {
    let live = true;
    Promise.resolve(api.rawSources()).then((next) => { if (live) setSources(next); }).catch(() => {});
    return () => { live = false; };
  }, [revision]);

  const add = async () => {
    await onAdd();
    await load();
  };
  const remove = async (source) => {
    await onRemove(source, {
      name: baseName(source.path) || source.path,
      others: sources.length > 1,
      onStart: () => setRemoving(source.path),
    });
    setRemoving(null);
    await load();
  };

  return (
    <Group title={t("library.rawSources")} scope={t("scope.catalog")}>
      {sources?.length === 0 ? <div className="py-3 text-[11px] text-muted2">{t("library.rawSourcesNone")}</div> : null}
      {(sources || []).map((source) => (
        <FieldRow key={source.path} label={baseName(source.path) || source.path} hint={source.path}>
          <span className="flex items-center gap-3 text-[11px] tabular-nums text-muted2" data-raw-source={source.path} data-state={source.state}>
            {AWAY[source.state] ? <span className="text-[#EF9F27]">{t(AWAY[source.state])}</span> : null}
            <span>
              {removing === source.path
                ? t("library.rawSourceRemoving")
                : t("library.rawSourceStats", { raws: source.raws.toLocaleString(), photos: source.photos.toLocaleString() })}
            </span>
            <IconActionButton danger title={t("library.remove")} disabled={!!removing} onClick={() => void remove(source)}><Trash2 /></IconActionButton>
          </span>
        </FieldRow>
      ))}
      <div className="py-3">
        <SecondaryButton onClick={() => void add()} disabled={!!removing}>
          <span className="inline-flex items-center gap-1.5">
            <FolderPlus className="h-3.5 w-3.5" />
            {t("library.rawSourceAdd")}
          </span>
        </SecondaryButton>
      </div>
    </Group>
  );
}
