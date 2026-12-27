// A width for each of the four sides: the margins around the photo, and its inner border. Four
// scrub inputs with a link: linked moves all four together. Widths that differ (a template's bar
// at the bottom) unlink them, or the first edit would make them all one.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, Link2Off } from "lucide-react";
import { NumberInput } from "../../../../ui";
import { EDGES } from "./edges";

/**
 * @param {object} props
 *   label: what they are the widths of
 *   values: { top, right, bottom, left }, whole numbers of 0..100
 *   onChange(patch): those that changed, live; onCommit(): let go of
 *   children: what stands beside the link
 */
export default function EdgeInputs({ label, values, onChange, onCommit, children = null, ...rest }) {
  const { t } = useTranslation("editor");
  const areOne = EDGES.every(([edge]) => values[edge] === values.top);
  const [linked, setLinked] = useState(true);
  useEffect(() => { if (!areOne) setLinked(false); }, [areOne]);

  return (
    <div className="flex flex-col gap-1.5" {...rest}>
      <div className="flex items-center gap-1.5 text-[10px] text-muted2">
        <span className="mr-auto">{label}</span>
        {children}
        <button
          type="button"
          title={linked ? t("border.linked") : t("border.unlinked")}
          aria-pressed={linked}
          onClick={() => setLinked((v) => !v)}
          className={`flex h-5 w-5 items-center justify-center rounded transition ${linked ? "bg-[rgb(var(--accent-color)/0.16)] text-[rgb(var(--accent-color))]" : "text-muted2 hover:bg-hover hover:text-text"}`}
        >
          {linked ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
        </button>
      </div>
      <div role="group" aria-label={label} className="flex items-center justify-between gap-1">
        {EDGES.map(([edge, Icon]) => (
          <div key={edge} className="flex items-center gap-1" title={t(`border.${edge}`)}>
            <Icon className="h-3 w-3 shrink-0 text-muted2" />
            <NumberInput
              drag
              className="w-9"
              ariaLabel={t(`border.${edge}`)}
              min={0} max={100}
              value={values[edge]}
              onChange={(v) => onChange(linked ? Object.fromEntries(EDGES.map(([side]) => [side, v])) : { [edge]: v })}
              onCommit={onCommit}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
