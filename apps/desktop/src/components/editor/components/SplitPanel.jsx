// Seamless split's panel: panel aspect presets, panel count stepper,
// coverage readout, the N-panel carousel preview, the output folder, and in
// its foot Done, the way out, by the export. Presentational — EditorOverlay owns the state and passes the
// commit handlers (mirrors CropPanel). The readouts are of the panels' whole
// pixels the files are cut on (`windows`), the previews of the stage picture.

import { useEffect, useRef } from "react";
import { Minus, Plus, RotateCcw, FolderOpen } from "lucide-react";
import AspectChoice, { RatioInputs, inOrder } from "../../AspectChoice";
import FooterButton from "./FooterButton";
import {
  SPLIT_ASPECT_KEYS, CUSTOM_SPLIT_ASPECT_KEY, MIN_SPLIT_COUNT, MAX_SPLIT_COUNT,
  MIN_CUSTOM_ASPECT_SIDE, MAX_CUSTOM_ASPECT_SIDE, isValidCustomAspect, panelSizeLabel,
} from "../splitMath";
import api from "../../../api";
import { shortcutLabel, useShortcuts } from "../../../shortcuts/store";
import { Button, Checkbox, cx } from "../../../ui";
import { CornerRoom } from "../../CornerCards";

const RATIOS = inOrder(SPLIT_ASPECT_KEYS);

// The characters at the end of a path that are always shown (the folder name is what
// matters): in a line too narrow for the whole of it, what is before them is cut. A
// character is one with its marks (macOS may write an accent as one), or an emoji.
const PATH_END = /(?:\P{M}\p{M}*){1,16}$/u;

// One panel of the carousel preview, drawn from the stage picture (useSplitPicture):
// `panel` is its window there. Empty while there is none.
function PanelThumb({ source, panel, index }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!source?.width || !source?.height || !panel?.width || !panel?.height) {
      canvas.width = 0;
      return;
    }
    const maxEdge = 160;
    const scale = Math.min(1, maxEdge / Math.max(panel.width, panel.height));
    canvas.width = Math.max(1, Math.round(panel.width * scale));
    canvas.height = Math.max(1, Math.round(panel.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, panel.x, panel.y, panel.width, panel.height, 0, 0, canvas.width, canvas.height);
  }, [source, panel?.x, panel?.y, panel?.width, panel?.height]);
  return (
    <div className="relative h-full min-w-0 shrink overflow-hidden rounded-[4px] bg-app" style={{ aspectRatio: `${panel.width} / ${panel.height}` }}>
      <canvas ref={ref} className="block h-full w-full" />
      <span className="absolute left-1 top-1 text-[10px] font-semibold text-white drop-shadow">{index + 1}</span>
    </div>
  );
}

export default function SplitPanel({
  t,
  aspectKey, customAspect, onCommitAspect,
  count, isAutoCount, onCommitCount,
  board, windows, region, picture,
  onResetRegion,
  preset, choosing, outputDir, subfolder, onSubfolderChange, onChooseFolder, onUseOriginalFolder = null,
  folder, addToFolder, onAddToFolderChange,
  canExport,
  exporting, progress, onExport,
  onDone,
}) {
  useShortcuts();
  const exportKey = shortcutLabel("app.export");
  const isCustom = aspectKey === CUSTOM_SPLIT_ASPECT_KEY;
  // Each panel's window on the stage picture, which is the artboard drawn smaller.
  const scaled = picture?.size && board?.w ? { x: picture.size.w / board.w, y: picture.size.h / board.h } : null;
  const previewPanels = (windows ?? []).map(({ left, top, width, height }) => (scaled
    ? { x: left * scaled.x, y: top * scaled.y, width: width * scaled.x, height: height * scaled.y }
    : { x: 0, y: 0, width, height }));
  const coverage = region ? `${Math.round(region.w * 100)}% × ${Math.round(region.h * 100)}%` : "–";
  const panelSize = panelSizeLabel(windows) ?? "–";
  const folderPath = outputDir || "–";
  const folderEnd = folderPath.search(PATH_END);
  // The web bridge has no file system: panels arrive as browser downloads.
  const hasFileSystem = api.can("fileSystem");

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-border/60 px-4 py-3">
          {/* The ratios here are of each panel, and upright only. */}
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("overlay.aspectRatio")}</div>
          <div className="mt-3">
            <AspectChoice label={t("overlay.aspectRatio")} options={RATIOS.map((key) => ({ key }))} value={aspectKey} onPick={(key) => onCommitAspect(key)} />
            <RatioInputs
              value={isCustom ? customAspect : null}
              isOn={isCustom}
              isValid={isValidCustomAspect}
              onCommit={(next) => onCommitAspect(CUSTOM_SPLIT_ASPECT_KEY, next)}
              labels={{ width: t("split.customWidth"), height: t("split.customHeight") }}
              min={MIN_CUSTOM_ASPECT_SIDE}
              max={MAX_CUSTOM_ASPECT_SIDE}
              testId="split-custom"
            />
          </div>
        </div>

        <div className="border-b border-border/60 px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("split.count")}</div>
          <div className="mt-3 flex items-center justify-between">
            <div className="inline-flex items-center overflow-hidden rounded-md bg-app">
              <button
                type="button"
                className="flex h-7 w-8 items-center justify-center text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35"
                disabled={count <= MIN_SPLIT_COUNT}
                onClick={() => onCommitCount(count - 1)}
                aria-label={t("split.fewer")}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-8 text-center text-[12px] font-semibold tabular-nums text-text" data-testid="split-count">{count}</span>
              <button
                type="button"
                className="flex h-7 w-8 items-center justify-center text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35"
                disabled={count >= MAX_SPLIT_COUNT}
                onClick={() => onCommitCount(count + 1)}
                aria-label={t("split.more")}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              className={cx(
                "rounded-md px-2 py-1 text-[11px] transition-colors",
                isAutoCount ? "bg-selected text-accent" : "text-muted hover:bg-hover hover:text-text",
              )}
              onClick={() => onCommitCount(null)}
            >
              {t("split.auto")}
            </button>
          </div>
        </div>

        <div className="border-b border-border/60 px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("split.coverage")}</div>
          <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] text-muted">
            <span>{t("split.region")}</span><span className="text-right text-text tabular-nums">{coverage}</span>
            <span>{t("split.panelOutput")}</span><span className="text-right text-text tabular-nums" data-testid="split-panel-size">{panelSize}</span>
          </div>
        </div>

        <div className="border-b border-border/60 px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("split.preview")}</div>
          <div className="mt-2 flex h-16 gap-1.5" data-testid="split-preview-strip">
            {previewPanels.map((panel, i) => (
              <PanelThumb key={i} source={scaled ? picture.canvas : null} panel={panel} index={i} />
            ))}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("split.output")}</div>
          {hasFileSystem ? (
            <>
              {preset ? (
                <div className="mt-2 break-all rounded-md bg-app px-2.5 py-2 text-[11px] text-muted">
                  {preset.destination === "fixed" ? preset.folder : t(`exports.${preset.destination}`, { ns: "settings" })}
                  {preset.destination === "source" && preset.subfolder ? ` / ${preset.subfolder}` : ""}
                </div>
              ) : (
                <>
                  <div className="mt-2 flex items-center gap-1.5">
                    <div
                      className="flex min-w-0 flex-1 overflow-hidden whitespace-pre rounded-md bg-app px-2.5 py-2 text-[11px] text-muted"
                      title={outputDir || ""}
                      data-testid="split-output-dir"
                      data-path={outputDir || ""}
                    >
                      <span className="min-w-0 overflow-hidden text-ellipsis">{folderPath.slice(0, folderEnd)}</span>
                      <span className="flex-none">{folderPath.slice(folderEnd)}</span>
                    </div>
                    <Button
                      variant="icon"
                      className="shrink-0 bg-app"
                      onClick={onChooseFolder}
                      title={t("split.chooseFolder")}
                      aria-label={t("split.chooseFolder")}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {onUseOriginalFolder ? (
                    <button
                      type="button"
                      className="mt-1 text-[11px] text-accent hover:underline"
                      data-testid="split-use-original-folder"
                      onClick={onUseOriginalFolder}
                    >
                      {t("split.useOriginalFolder")}
                    </button>
                  ) : null}
                  <Checkbox
                    className="mt-2"
                    label={t("split.subfolder")}
                    checked={subfolder}
                    onChange={onSubfolderChange}
                    testId="split-subfolder"
                  />
                </>
              )}
              {folder ? (
                <Checkbox
                  className="mt-2"
                  label={t("split.addToFolder", { name: folder.name })}
                  checked={addToFolder}
                  onChange={onAddToFolderChange}
                  testId="split-add-to-folder"
                />
              ) : null}
            </>
          ) : (
            <div className="mt-2 rounded-md bg-app px-2.5 py-2 text-[11px] leading-snug text-muted" data-testid="split-web-hint">
              {t("split.webDownloads", { count })}
            </div>
          )}
        </div>
      </div>
      <CornerRoom />

      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        <FooterButton icon={RotateCcw} onClick={onResetRegion} title={t("split.resetRegion")} testId="split-reset" />
        <div className="flex-1" />
        <FooterButton label={t("overlay.done")} onClick={(event) => onDone(event.currentTarget)} testId="split-done" />
        <FooterButton
          label={choosing ? t("exports.waiting", { ns: "settings" }) : exporting && progress
            ? t("split.exporting", { done: progress.done, total: progress.total })
            : t("split.exportN", { count })}
          onClick={onExport}
          disabled={!canExport}
          primary
          title={exportKey && !exporting ? [t("split.exportN", { count }), exportKey].join(" · ") : undefined}
          testId="split-export"
        />
      </div>
    </>
  );
}
