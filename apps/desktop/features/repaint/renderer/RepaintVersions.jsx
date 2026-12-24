// The photo's versions in the AI Repaint panel (versionRows.js). A press puts
// one in use, the original too: the next repaint is made of what is in use.
// Every other one whose file is there can be compared with the original, and says
// what it was made with. A row keeps its element as it is put in use (versionRows' keys), and
// what can't be pressed is aria-disabled: the keys' focus stays where it is.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Columns2, Rows2 } from "lucide-react";
import { canCompare, versionNameOf } from "../../../src/components/editor/inspect/versionNames";
import cx from "../../../src/ui/cx";
import { fileName, localFileUrl } from "../../../src/utils/format";

// A small picture of a version, so the list says what each one looks like: the
// catalog's 512 px preview, or the file of one that has none (but the
// original's, which may be a RAW). A picture that will not load (folder no
// longer allowed, file gone) leaves an empty tile.
function VersionThumb({ src }) {
  return (
    <span className="flex h-7 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-app/80">
      {src ? (
        <img
          src={localFileUrl(src)}
          alt=""
          className="h-full w-full object-cover"
          data-testid="repaint-version-thumb"
          onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
        />
      ) : null}
    </span>
  );
}

// The pair of compare buttons: side by side, one above the other. The one
// whose layout is showing is lit and closes the compare; the other opens it
// (or switches the layout). `name`: the version's. `disabled`: a file of the two
// is not there to show.
function CompareButtons({ name, afterPath, disabled, compareState, onCompareChange }) {
  const { t } = useTranslation("repaint");
  const comparing = compareState?.afterPath === afterPath;
  const layouts = [
    { layout: "side", icon: Columns2, on: comparing && compareState?.layout !== "stack", title: t("compareSide"), label: t("compareSideOf", { name }) },
    { layout: "stack", icon: Rows2, on: comparing && compareState?.layout === "stack", title: t("compareTopBottom"), label: t("compareTopBottomOf", { name }) },
  ];
  return (
    <span className="flex shrink-0">
      {layouts.map(({ layout, icon: Icon, on, title, label }) => (
        <button
          key={layout}
          type="button"
          className={cx(
            "flex h-5 w-5 items-center justify-center rounded transition-colors",
            on ? "text-[rgb(var(--accent-color))]" : disabled ? "cursor-default text-muted2/50" : "text-muted2 hover:text-text",
          )}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onCompareChange(on ? null : { afterPath, layout, name });
          }}
          aria-label={on ? t("exitCompare") : label}
          title={on ? t("exitCompare") : title}
        >
          <Icon className="h-3 w-3" />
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
    <div className="ml-6 mt-1 mb-1.5 space-y-1 rounded-md bg-app px-2.5 py-2 text-[11px] leading-5 text-muted">
      {made.prompt && <div><span className="text-muted2">{t("promptColon")} </span><span className="text-text">{made.prompt}</span></div>}
      {said.map(([label, value]) => value != null && value !== "" && (
        <div key={label}><span className="text-muted2">{label} </span>{value}</div>
      ))}
    </div>
  );
}

/**
 * @param {object} props
 *   rows: versionRows's
 *   onUse({ sid } | { jobId, assetId, path, at }): put a version of the edit in
 *     use, or a repaint only the library has; its promise resolves when that is
 *     done, or given up. The one in use too: pressed while another is on its
 *     way, it is to be kept
 *   compareState, onCompareChange: the comparison that is showing: { afterPath,
 *     layout: "side" | "stack", name }, what the version is called as it is asked
 *     for, or null
 */
export default function RepaintVersions({ rows, onUse, compareState, onCompareChange }) {
  const { t, i18n } = useTranslation("repaint");
  const { t: ofEditor } = useTranslation("editor");
  const [expanded, setExpanded] = useState(null);
  // The one pressed last, until its picture is there.
  const [pressed, setPressed] = useState(null);

  async function use({ key, sid, job, assetId, path, at, inUse }) {
    setPressed(inUse ? null : key);
    await onUse(sid ? { sid } : { jobId: job, assetId, path, at });
    setPressed((current) => (current === key ? null : current));
  }

  return (
    <div className="space-y-0.5">
      {rows.map((row) => {
        const { key, sid, via, inUse, state, canUse, path, previewPath, made, at } = row;
        const name = versionNameOf(row, ofEditor);
        const comparing = Boolean(via) && compareState?.afterPath === path;
        const cantUse = !inUse && !canUse;
        const isExpanded = expanded === key;
        const said = pressed === key ? "preparing" : state !== "ready" ? state : inUse ? "inUse" : null;
        return (
          <div key={key}>
            <div
              className={cx(
                "flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] transition-colors",
                comparing ? "bg-[rgb(var(--accent-color)/0.12)] text-[rgb(var(--accent-color))]"
                  : inUse ? "bg-[var(--fill-2)] text-text"
                    : cantUse ? "text-muted2/60" : "text-muted hover:bg-hover hover:text-text",
              )}
            >
              {made ? (
                <button
                  type="button"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted2"
                  onClick={() => setExpanded(isExpanded ? null : key)}
                  aria-expanded={isExpanded}
                  title={t("versionDetails")}
                >
                  <ChevronDown className={cx("h-3 w-3 transition-transform", !isExpanded && "-rotate-90")} />
                </button>
              ) : <span className="w-4 shrink-0" />}
              <button
                type="button"
                className={cx("flex min-w-0 flex-1 items-center gap-2 rounded text-left", (inUse || cantUse) && "cursor-default")}
                data-testid="repaint-version"
                aria-pressed={inUse}
                aria-disabled={cantUse || undefined}
                onClick={() => {
                  if (!cantUse) void use(row);
                }}
                title={!sid ? [at && inFull(at, i18n.language), fileName(path)].filter(Boolean).join("\n") : inUse || cantUse ? undefined : t("useVersion")}
              >
                <VersionThumb src={previewPath ?? (via ? path : null)} />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {said ? <span className="shrink-0 text-muted2">{said === "inUse" ? t("versionState.inUse") : ofEditor(`image.versions.state.${said}`)}</span> : null}
              </button>
              {via && state !== "missing" ? (
                <CompareButtons
                  name={name}
                  afterPath={path}
                  disabled={!canCompare(row, rows[0])}
                  compareState={compareState}
                  onCompareChange={onCompareChange}
                />
              ) : null}
            </div>
            {isExpanded && <MadeWith made={made} path={path} at={at} />}
          </div>
        );
      })}
    </div>
  );
}
