// The LUT that is on, in the photo's panel under its row (ImageInspector): its strength, the
// way to take it off, and what is wrong with it, if anything. Nothing here knows of the list
// or loads it: the row above opens that. The strength and the fault are the list's too.

import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button, SliderRow } from "../../../src/ui";

/** `onStrength(strength, { commit })`, 0 to 1: `commit` once a drag or a key ends. */
export function LutStrength({ strength, onStrength, ...row }) {
  const { t } = useTranslation("lut");
  return (
    <SliderRow
      label={t("strength")}
      min={0} max={100} step={1}
      value={Math.round(strength * 100)}
      valueMode="text" suffix="%"
      onChange={(v) => onStrength(v / 100)}
      onCommit={(v) => onStrength(v / 100, { commit: true })}
      resetValue={100}
      testId="lut-strength"
      {...row}
    />
  );
}

/** `fault`: useLutTool's, or null for nothing. */
export function LutFault({ fault }) {
  const { t } = useTranslation("lut");
  if (!fault) return null;
  return (
    <div className="mt-1.5 text-[11px] leading-snug text-amber-400" data-testid="lut-selected-error">
      {fault === "missing" ? t("selectedMissing") : t(`errors.${fault}`, { defaultValue: fault })}
    </div>
  );
}

/**
 * @param {object} props
 *   strength: the LUT's, 0 to 1; onStrength(strength, { commit }): LutStrength's
 *   fault: why it can't be applied, a code of the LUT's errors ("missing": its file is gone),
 *     or null
 *   onRemove(): the LUT is taken off
 */
export default function LutRow({ strength, fault = null, onStrength, onRemove }) {
  const { t } = useTranslation("lut");
  return (
    <div className="pl-2">
      <div className="flex items-center gap-1">
        <LutStrength strength={strength} onStrength={onStrength} compact className="min-w-0 flex-1" />
        <Button variant="icon" size="xs" className="flex-none" data-testid="lut-clear" title={t("remove")} aria-label={t("remove")} onClick={() => onRemove()}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      <LutFault fault={fault} />
    </div>
  );
}
