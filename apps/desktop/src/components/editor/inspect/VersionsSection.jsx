// The versions of the photo, in Properties' panel of it (docs/edit-document.md 8.10): the
// original, its repaints and what was saved of it as a new version while it was edited. The
// one pressed is what the edit goes on with, a step of it. Listed once there are two; by the
// heading, what saves the photo with what is on it as one more. A control that can't be
// pressed is aria-disabled, not disabled, and a row keeps its element as another is put in
// use: the keys' focus stays where it is.

import { useTranslation } from "react-i18next";
import { Columns2, FilePlus2, Loader } from "lucide-react";
import { Section } from "../text/controls";
import { versionNameOf } from "./versionNames";

// Whether there is no file to read: one that is held can be used all the same.
const isAway = ({ state }) => state === "missing" || state === "offline";

/**
 * @param {object} props
 *   rows: the versions, the original first, then the newest first: { sid, via, number, inUse, size: { w, h } or null,
 *     state: "ready" | "preparing" | "missing" | "offline" | "notInLibrary" | "changed",
 *     canUse }. In place of its size, one that is not ready says what it is
 *   onUse(sid): the one pressed, to be put in use. The one in use too: pressed while another
 *     is on its way, it is to be kept
 *   onCompare(sid): one shown beside the original
 *   newVersion: { onSave(), disabled, reason, busy }, reason: why it can't be saved, in words,
 *     or null; busy: it is being saved. Null: nothing is saved here (the web)
 */
export default function VersionsSection({ rows, onUse, onCompare, newVersion = null }) {
  const { t } = useTranslation("editor");
  const cantSave = !!newVersion && (newVersion.disabled || newVersion.busy);
  const save = newVersion && (
    <button
      type="button"
      data-testid="image-new-version"
      aria-disabled={cantSave || undefined}
      title={newVersion.reason ?? undefined}
      onClick={() => {
        if (!cantSave) newVersion.onSave();
      }}
      className={[
        "-my-1 inline-flex h-6 items-center gap-1.5 rounded bg-[var(--fill)] px-2 text-[11px] font-medium transition-colors",
        cantSave ? "cursor-default text-muted2/60" : "text-text hover:bg-[var(--fill-2)]",
      ].join(" ")}
    >
      {newVersion.busy ? <Loader className="spinner-steps h-3 w-3" /> : <FilePlus2 className="h-3 w-3" />}
      {t(newVersion.busy ? "overlay.saving" : "image.newVersion")}
    </button>
  );
  return (
    <Section label={t("image.versions.title")} action={save}>
      {rows.length > 1 && (
        <div className="flex flex-col gap-0.5">
          {rows.map((row) => {
            const { sid, via, inUse, size, state, canUse } = row;
            const name = versionNameOf(row, t);
            const cantUse = !inUse && !canUse;
            // It is of two files, this one's and the original's, which an edit on another
            // version is opened without.
            const cantCompare = isAway(row) || isAway(rows[0]) || (cantUse && state !== "preparing");
            const compare = t("image.versions.compare", { name });
            return (
              <div
                key={sid}
                data-version={sid}
                data-version-state={state}
                className={["flex h-7 items-center rounded-md pr-1 transition-colors", inUse ? "bg-[var(--fill-2)]" : cantUse ? "" : "hover:bg-hover"].join(" ")}
              >
                <button
                  type="button"
                  data-testid="version-use"
                  aria-pressed={inUse}
                  aria-disabled={cantUse || undefined}
                  onClick={() => {
                    if (!cantUse) onUse(sid);
                  }}
                  className={[
                    "flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-[11px]",
                    cantUse ? "cursor-default text-muted2/60" : inUse ? "text-text" : "text-muted hover:text-text",
                  ].join(" ")}
                >
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span className={`flex-none tabular-nums ${cantUse ? "" : "text-muted2"}`}>
                    {state === "ready" ? size && `${size.w} × ${size.h}` : t(`image.versions.state.${state}`)}
                  </span>
                </button>
                {/* The original is what the others are compared with: only the room for the
                    button, so the sizes line up. */}
                {via ? (
                  <button
                    type="button"
                    data-testid="version-compare"
                    aria-label={compare}
                    title={compare}
                    aria-disabled={cantCompare || undefined}
                    onClick={() => {
                      if (!cantCompare) onCompare(sid);
                    }}
                    className={[
                      "flex h-[22px] w-[22px] flex-none items-center justify-center rounded transition-colors",
                      cantCompare ? "cursor-default text-muted2/50" : "text-muted2 hover:bg-hover hover:text-text",
                    ].join(" ")}
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                  </button>
                ) : <span className="w-[22px] flex-none" />}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
