import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Cpu, FolderOpen, FolderInput, FolderPlus, RefreshCw, Trash2, Palette } from "lucide-react";
import api from "../../api";
import { AdvancedOptions } from "../../ui";
import { baseName, fileName } from "../../utils/format";
import { Group, FieldRow, Toggle, SecondaryButton, IconActionButton } from "./SettingsPrimitives";
import { settingsGroups } from "../../../features/index.js";
import { FORMATS } from "../../../shared/formats.mjs";
import { showCatalogSources } from "../CatalogSources";
import { showCatalogHistory } from "../CatalogHistory";
import CatalogStorage from "./CatalogStorage";
import RawSourcesGroup from "./RawSourcesGroup";
import { setRawPairsMode } from "../../hooks/rawPairsNotice";

// What the import takes, from the format registry (the sidecar's
// media_workspace/formats.py through shared/formats.generated.mjs): one line
// of extensions per kind. Not a document: this is where the import summary's
// "Supported formats" lands, and it can't go stale. JPEG XL only where this
// computer decodes it: elsewhere an import skips it.
const EXTENSIONS_BY_KIND = Object.fromEntries(["image", "raw", "video", "audio"].map((kind) => [
  kind,
  FORMATS.filter((format) => format.kind === kind && (format.family !== "jxl" || api.can("jxl"))).flatMap((format) => format.extensions).map((ext) => ext.slice(1)).sort(),
]));

function FormatList({ kind }) {
  return (
    <div className="flex flex-wrap gap-1" data-format-list={kind}>
      {EXTENSIONS_BY_KIND[kind].map((ext) => (
        <span key={ext} className="rounded bg-hover px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted2">{ext}</span>
      ))}
    </div>
  );
}

// Dominant colours: how many photos have them, and the two ways to run the
// job by hand — the missing ones (normally done on open), or every photo
// again (after the extraction changed).
function ColorAnalysisRow() {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState(null);
  const refresh = useCallback(async () => {
    try { setStatus(await api.getColorsStatus()); } catch { setStatus(null); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  // While a run is going, keep the numbers moving.
  useEffect(() => {
    if (!status?.running) return undefined;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [status?.running, refresh]);
  const start = async (force) => {
    const started = await api.startColorAnalysis({ force, priority: 5 });
    window.dispatchEvent(new CustomEvent("colors:started", { detail: started }));
    await refresh();
  };
  const total = (status?.analyzed || 0) + (status?.missing || 0);
  const hint = status?.running
    ? t("library.colorsRunning")
    : t("library.colorsHint", { analyzed: status?.analyzed || 0, missing: status?.missing || 0 });
  return (
    <FieldRow label={t("library.colors")} hint={hint}>
      <SecondaryButton onClick={() => start(false)} disabled={!status || status.running || !(status.missing > 0 || status.stale)}>
        <span className="inline-flex items-center gap-1.5"><Palette className="h-3.5 w-3.5" />{t("library.colorsAnalyzeMissing")}</span>
      </SecondaryButton>
      <SecondaryButton icon={RefreshCw} onClick={() => start(true)} disabled={!status || status.running || total === 0}>
        {t("library.colorsReanalyze")}
      </SecondaryButton>
    </FieldRow>
  );
}

// Same-shot RAW+JPG pairs shown as one photo or two (a catalog setting;
// docs/raw-jpg-pairing-plan.md). Switching redraws the library.
function RawPairsRow() {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(api.rawPairsStatus()).then((next) => { if (!cancelled) setStatus(next || null); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const change = async (merge) => {
    setStatus((current) => (current ? { ...current, mode: merge ? "merge" : "separate" } : current));
    try {
      setStatus(await setRawPairsMode(merge ? "merge" : "separate"));
    } catch {
      setStatus(await Promise.resolve(api.rawPairsStatus()).catch(() => null));
    }
  };
  return (
    <FieldRow label={t("library.rawPairs")} hint={status?.pairs > 0 ? t("library.rawPairsCount", { count: status.pairs }) : undefined}>
      <span data-testid="raw-pairs-setting" data-mode={status?.mode || ""} className="contents">
        <Toggle on={(status?.mode || "merge") === "merge"} onChange={change} />
      </span>
    </FieldRow>
  );
}

// Strip the catalog extension for a friendlier display name.
function catalogName(p) {
  if (!p) return null;
  const base = fileName(p) || p;
  return base.replace(/\.(afcatalog|mwcatalog)$/i, "");
}

function FinderButton({ onClick, label }) {
  return (
    <SecondaryButton onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        <FolderOpen className="h-3.5 w-3.5" />
        {label}
      </span>
    </SecondaryButton>
  );
}

function OpenFolderButton({ kind, label }) {
  return <FinderButton onClick={() => void api.openCacheDir(kind)} label={label} />;
}

export default function LibrarySettings({ onModels, info, summary, onSwitchCatalog, onClose, rawSources }) {
  const { t } = useTranslation("settings");
  const [generateHd, setGenerateHd] = useState(false);
  const [analyzeColors, setAnalyzeColors] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [watched, setWatched] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = (await api.getPreviewSettings()) || {};
      if (!cancelled) setGenerateHd(stored.generateHd === true);
      if (!cancelled) setAnalyzeColors(stored.analyzeColors !== false);
      const dirs = await api.getWatchedDirs?.();
      if (!cancelled) setWatched(Array.isArray(dirs) ? dirs : []);
    })();
    return () => { cancelled = true; };
  }, []);

  const setHd = useCallback((value) => {
    setGenerateHd(value);
    void api.savePreviewSettings({ generateHd: value });
  }, []);
  const setColors = useCallback((value) => {
    setAnalyzeColors(value);
    void api.savePreviewSettings({ analyzeColors: value });
  }, []);

  const catalogPath = info?.catalogPath || null;
  const isScratch = !catalogPath || catalogPath === info?.scratchCatalogPath;

  // summary breaks out image/raw/audio; videos are the remainder of the total.
  const totalAssets = summary?.assets ?? 0;
  const imageAssets = summary?.image_assets ?? 0;
  const rawAssets = summary?.raw_assets ?? 0;
  const audioAssets = summary?.audio_assets ?? 0;
  const videoAssets = Math.max(0, totalAssets - imageAssets - rawAssets - audioAssets);

  const switchTo = useCallback(async (resolver) => {
    if (switching) return;
    setSwitching(true);
    try {
      const target = await resolver();
      if (target === undefined) return; // user cancelled the picker
      await onSwitchCatalog?.(target);
      onClose?.(); // let the freshly-loaded library show through
    } finally {
      setSwitching(false);
    }
  }, [switching, onSwitchCatalog, onClose]);

  const openCatalog = useCallback(
    () => switchTo(async () => (await api.pickCatalog?.()) || undefined),
    [switchTo],
  );
  const newCatalog = useCallback(
    () => switchTo(async () => (await api.createCatalog?.()) || undefined),
    [switchTo],
  );

  const addWatchedDir = useCallback(async () => {
    const picked = await api.pickDirectories?.("image");
    if (!picked?.length) return;
    let next = watched;
    for (const p of picked) next = await api.addWatchedDir(p);
    setWatched(Array.isArray(next) ? next : []);
  }, [watched]);

  const removeWatchedDir = useCallback(async (dir) => {
    const next = await api.removeWatchedDir(dir);
    setWatched(Array.isArray(next) ? next : []);
  }, []);

  return (
    <div>
      <Group title={t("library.currentCatalog")} scope={t("scope.catalog")}>
        <FieldRow
          label={isScratch ? t("library.catalogScratch") : catalogName(catalogPath)}
          hint={isScratch ? t("library.catalogScratchHint") : catalogPath}
        >
          {!isScratch && (
            <FinderButton onClick={() => api.revealPath?.(catalogPath)} label={t("library.revealInFinder")} />
          )}
        </FieldRow>
        <FieldRow label={t("library.catalogContents")}>
          <span className="text-[11px] tabular-nums text-muted">
            {t("library.catalogStats", { assets: totalAssets, photos: imageAssets, videos: videoAssets })}
            {audioAssets > 0 && t("library.audioCount", { count: audioAssets })}
          </span>
        </FieldRow>
        {api.has("catalogSource") && (
          <FieldRow label={t("app:sources.title")} hint={t("app:sources.direction")}>
            <SecondaryButton onClick={showCatalogSources}>{t("app:sources.manage")}</SecondaryButton>
          </FieldRow>
        )}
        {api.has?.("rawPairsStatus") ? <RawPairsRow /> : null}
        <FieldRow label={t("library.switchCatalog")} hint={t("library.switchCatalogHint")}>
          {api.has("catalogHistory") && <SecondaryButton onClick={showCatalogHistory}>{t("app:history.title")}</SecondaryButton>}
          <SecondaryButton onClick={openCatalog} disabled={switching}>
            <span className="inline-flex items-center gap-1.5">
              <FolderInput className="h-3.5 w-3.5" />
              {t("library.openCatalog")}
            </span>
          </SecondaryButton>
          <SecondaryButton onClick={newCatalog} disabled={switching}>
            <span className="inline-flex items-center gap-1.5">
              <FolderPlus className="h-3.5 w-3.5" />
              {t("library.newCatalog")}
            </span>
          </SecondaryButton>
        </FieldRow>
      </Group>
      <Group title={t("library.watchedTitle")} subtitle={t("library.watchedSubtitle")} scope={t("scope.catalog")}>
        {watched.length === 0 ? (
          <div className="py-3 text-[11px] text-muted2">{t("library.noWatched")}</div>
        ) : (
          watched.map((dir) => (
            <FieldRow key={dir} label={baseName(dir)} hint={dir}>
              <IconActionButton danger title={t("library.remove")} onClick={() => removeWatchedDir(dir)}><Trash2 /></IconActionButton>
            </FieldRow>
          ))
        )}
        <div className="py-3">
          <SecondaryButton onClick={addWatchedDir}>
            <span className="inline-flex items-center gap-1.5">
              <FolderPlus className="h-3.5 w-3.5" />
              {t("library.addFolder")}
            </span>
          </SecondaryButton>
        </div>
      </Group>
      {rawSources && catalogPath && <RawSourcesGroup key={catalogPath} {...rawSources} />}
      <Group title={t("library.formatsTitle")} subtitle={t("library.formatsSubtitle")}>
        <FieldRow label={t("library.formatsPhotos")} stack><FormatList kind="image" /></FieldRow>
        <FieldRow label={t("library.formatsRaw")} stack><FormatList kind="raw" /></FieldRow>
        <FieldRow label={t("library.formatsVideo")} stack><FormatList kind="video" /></FieldRow>
        <FieldRow label={t("library.formatsAudio")} stack><FormatList kind="audio" /></FieldRow>
      </Group>
      <Group title={t("library.previewsTitle")}>
        <FieldRow label={t("library.generateHd")} hint={t("library.generateHdHint")}>
          <Toggle on={generateHd} onChange={setHd} />
        </FieldRow>
      </Group>
      {api.can("colors") && (
        <Group title={t("library.analysisTitle")}>
          <FieldRow label={t("library.colorsAuto")} hint={t("library.colorsAutoHint")}>
            <Toggle on={analyzeColors} onChange={setColors} />
          </FieldRow>
          <ColorAnalysisRow />
          {catalogPath && api.has("semanticStatus") && (
            <FieldRow label={t("semantic.title")}>
              <SecondaryButton icon={Cpu} onClick={onModels}>{t("models.manage")}</SecondaryButton>
            </FieldRow>
          )}
        </Group>
      )}
      {/* The feature modules' groups on this tab (today: the LUT library), each
          shown only where its feature is available. */}
      {settingsGroups("library").map(({ id, capability, SettingsGroup }) => (api.can(capability) ? <SettingsGroup key={id} /> : null))}
      <Group title={t("library.cacheStorage")} subtitle={t("library.cacheSummary")}>
        {catalogPath && api.has("catalogStorage") && <CatalogStorage key={catalogPath} catalogPath={catalogPath} />}
        <AdvancedOptions label={t("library.advancedCache")}>
          <p className="text-[11px] text-muted2">{t("library.cacheSubtitle")}</p>
          <FieldRow label={t("library.depthMaps")} hint={t("library.depthMapsHint")}>
            <OpenFolderButton kind="depth" label={t("library.openFolder")} />
          </FieldRow>
          <FieldRow label={t("library.stickerLibrary")} hint={t("library.stickerLibraryHint")}>
            <OpenFolderButton kind="stickers" label={t("library.openFolder")} />
          </FieldRow>
          <FieldRow label={t("library.videoProxies")} hint={t("library.videoProxiesHint")}>
            <OpenFolderButton kind="videoProxies" label={t("library.openFolder")} />
          </FieldRow>
          <FieldRow label={t("library.videoFrames")} hint={t("library.videoFramesHint")}>
            <OpenFolderButton kind="videoFrames" label={t("library.openFolder")} />
          </FieldRow>
          <FieldRow label={t("library.renders")} hint={t("library.rendersHint")}>
            <OpenFolderButton kind="renders" label={t("library.openFolder")} />
          </FieldRow>
        </AdvancedOptions>
      </Group>
    </div>
  );
}
