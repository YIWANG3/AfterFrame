// The photo's versions in the AI Repaint panel (versionRows.js), over its settings and out of
// their scrolling: one row that scrolls sideways, the original first, then the newest first, so
// what was just made is beside what it was made of. A press puts one in use, the original too:
// the next repaint is made of what is in use. Under them, of the one in use: its size, the
// comparison with the original and what it was made with. A cell keeps its element as it is put
// in use (versionRows' keys), and what can't be pressed is aria-disabled: the keys' focus stays
// where it is.

import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, Info, Loader2, Rows2 } from "lucide-react";
import { showCell } from "../../../src/components/editor/components/showCell";
import { canCompare, versionNameOf, whyNotUsed } from "../../../src/components/editor/inspect/versionNames";
import cx from "../../../src/ui/cx";
import { fileName, localFileUrl } from "../../../src/utils/format";

const PICTURE = "relative flex h-14 w-full items-center justify-center overflow-hidden rounded-app bg-[var(--fill)]";
const NAME = "mt-1 truncate text-center text-[10px] leading-4";

// The pair of compare buttons: side by side, one above the other. The one
// whose layout is showing is lit and closes the compare; the other opens it
// (or switches the layout). `name`: the version's; `afterPreview`: its small picture. `disabled`: a file of the two
// is not there to show.
function CompareButtons({ name, afterPath, afterPreview, disabled, compareState, onCompareChange }) {
  const { t } = useTranslation("repaint");
  const comparing = compareState?.afterPath === afterPath;
  const layouts = [
    { layout: "side", icon: Columns2, on: comparing && compareState?.layout !== "stack", title: t("compareSide"), label: t("compareSideOf", { name }) },
    { layout: "stack", icon: Rows2, on: comparing && compareState?.layout === "stack", title: t("compareTopBottom"), label: t("compareTopBottomOf", { name }) },
  ];
  return (
    <span className="flex shrink-0 gap-1">
      {layouts.map(({ layout, icon: Icon, on, title, label }) => (
        <button
          key={layout}
          type="button"
          className={cx(
            "flex h-6 w-6 items-center justify-center rounded-full transition-colors",
            on ? "bg-[var(--fill-2)] text-text" : disabled ? "cursor-default text-muted2/50" : "hover:bg-hover hover:text-text",
          )}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onCompareChange(on ? null : { afterPath, afterPreview, layout, name });
          }}
          aria-label={on ? t("exitCompare") : label}
          title={on ? t("exitCompare") : title}
        >
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </span>
  );
}

const inFull = (at, language) => new Date(at).toLocaleString(language);

function MadeWith({ made, path, at }) {
  const { t, i18n } = useTranslation("repaint");
  const said = [
    [t("fileColon"), fileName(path)],
    [t("providerColon"), made.provider && [made.provider, made.model].filter(Boolean).join(" / ")],
    [t("temperatureColon"), made.temperature],
    [t("resolutionColon"), made.resolution],
    [t("aspectRatioColon"), made.aspect_ratio],
    [t("createdColon"), at && inFull(at, i18n.language)],
  ];
  return (
    <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-md bg-app px-2.5 py-2 text-[11px] leading-5 text-muted">
      {made.prompt && <div><span className="text-muted2">{t("promptColon")} </span><span className="text-text">{made.prompt}</span></div>}
      {said.map(([label, value]) => value != null && value !== "" && (
        <div key={label}><span className="text-muted2">{label} </span>{value}</div>
      ))}
    </div>
  );
}

// `name`: the version's; `said`: what its state is, in words, in the name's place, or null.
// Its picture is the catalog's 512 px preview, or the file of one that has none (but the
// original's, which may be a RAW). One that will not load (folder no longer allowed, file
// gone) leaves an empty cell.
function VersionCell({ row, name, said, isComing, title, onPress }) {
  const { via, inUse, canUse, path, previewPath } = row;
  const cantUse = !inUse && !canUse;
  const src = previewPath ?? (via ? path : null);
  return (
    <button
      type="button"
      className={cx("group block text-left", (inUse || cantUse) && "cursor-default")}
      data-testid="repaint-version"
      aria-pressed={inUse}
      aria-disabled={cantUse || undefined}
      aria-label={said ? `${name}, ${said}` : name}
      title={title}
      onClick={() => {
        if (!cantUse) onPress();
      }}
    >
      <span className={PICTURE}>
        {src && (
          <img
            src={localFileUrl(src)}
            alt=""
            className={cx("h-full w-full object-cover transition-opacity", cantUse ? "opacity-30" : !inUse && "opacity-80 group-hover:opacity-100")}
            data-testid="repaint-version-thumb"
            onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
          />
        )}
        {isComing && <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white"><Loader2 className="h-4 w-4 animate-spin" /></span>}
        {/* Over the picture, with a dark line inside it: it shows on a bright one too. */}
        {inUse && <span className="absolute inset-0 rounded-app shadow-[inset_0_0_0_1.5px_rgb(var(--accent-color)),inset_0_0_0_3px_rgb(var(--chrome-bg))]" />}
      </span>
      <span className={cx("block", NAME, inUse ? "text-text" : cantUse ? "text-muted2/60" : "text-muted2 group-hover:text-text")}>{said ?? name}</span>
    </button>
  );
}

/**
 * @param {object} props
 *   rows: versionRows's
 *   isMaking: a repaint of this photo runs: it has a cell where it will be, after the original
 *   onUse({ sid } | { jobId, assetId, path, at }): put a version of the edit in
 *     use, or a repaint only the library has; its promise resolves when that is
 *     done, or given up. The one in use too: pressed while another is on its
 *     way, it is to be kept
 *   compareState, onCompareChange: the comparison that is showing: { afterPath, afterPreview,
 *     layout: "side" | "stack", name }, what the version is called as it is asked
 *     for, or null
 */
export default function RepaintVersions({ rows, isMaking = false, onUse, compareState, onCompareChange }) {
  const { t, i18n } = useTranslation("repaint");
  const { t: ofEditor } = useTranslation("editor");
  const [isExplained, setExplained] = useState(false);
  // The one pressed last, until its picture is there.
  const [pressed, setPressed] = useState(null);
  // In sight: the one being made, else the one in use.
  const at = isMaking ? 1 : rows.findIndex(({ inUse }) => inUse);
  const showCurrent = useCallback((strip) => showCell(strip, at), [at]);

  async function use({ key, sid, job, assetId, path, at: when, inUse }) {
    setPressed(inUse ? null : key);
    await onUse(sid ? { sid } : { jobId: job, assetId, path, at: when });
    setPressed((current) => (current === key ? null : current));
  }

  const cells = rows.map((row) => {
    const { key, sid, inUse, canUse, state, path, at: when } = row;
    const isComing = pressed === key || state === "preparing";
    const hint = !sid ? [when && inFull(when, i18n.language), fileName(path)] : [versionNameOf(row, ofEditor), !inUse && canUse && t("useVersion"), whyNotUsed(row, ofEditor)];
    return (
      <VersionCell
        key={key}
        row={row}
        name={versionNameOf(row, ofEditor)}
        said={isComing ? ofEditor("image.versions.state.preparing") : state === "ready" ? null : ofEditor(`image.versions.state.${state}`)}
        isComing={isComing}
        title={hint.filter(Boolean).join("\n")}
        onPress={() => void use(row)}
      />
    );
  });
  const current = rows.find(({ inUse }) => inUse);
  const { via, made, size, path } = current ?? {};
  const name = current && versionNameOf(current, ofEditor);

  return (
    <div role="group" aria-label={t("versions")} data-testid="repaint-versions">
      <div ref={showCurrent} className="-mr-4 flex gap-1.5 overflow-x-auto pr-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:w-[76px] [&>*]:flex-none">
        {cells[0]}
        {isMaking && (
          <div key="making" role="status" data-testid="repaint-making">
            <div className={PICTURE}><Loader2 className="h-4 w-4 animate-spin text-muted" /></div>
            <div className={cx(NAME, "text-muted2")}>{t("generating")}</div>
          </div>
        )}
        {cells.slice(1)}
      </div>
      {/* There for the original too, so that nothing under it moves as another is put in use. */}
      {current && (
        <div className="mt-1.5 flex h-6 items-center gap-1 text-[11px] text-muted2">
          <span className="min-w-0 flex-1 truncate tabular-nums">{[name, size && `${size.w} × ${size.h}`].filter(Boolean).join(" · ")}</span>
          {via && (
            <CompareButtons
              name={name}
              afterPath={path}
              afterPreview={current.previewPath}
              disabled={!canCompare(current, rows[0])}
              compareState={compareState}
              onCompareChange={onCompareChange}
            />
          )}
          {made && (
            <button
              type="button"
              className={cx("flex h-6 w-6 items-center justify-center rounded-full transition-colors", isExplained ? "bg-[var(--fill-2)] text-text" : "hover:bg-hover hover:text-text")}
              onClick={() => setExplained((was) => !was)}
              aria-expanded={isExplained}
              aria-label={t("versionDetails")}
              title={t("versionDetails")}
            >
              <Info className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
      {isExplained && made && <MadeWith made={made} path={path} at={current.at} />}
    </div>
  );
}
