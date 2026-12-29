// Of the LUT that is on, over the list (LutPanel.jsx): its strength, and what is wrong with it,
// if anything.

import { useTranslation } from "react-i18next";
import { SliderRow } from "../../../src/ui";

/** `onStrength(strength, { commit })`, 0 to 1: `commit` once a drag or a key ends. */
export function LutStrength({ strength, onStrength }) {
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
    />
  );
}

/** `fault`: why it can't be applied, a code of the LUT's errors ("missing": its file is gone), or
 *  null for nothing. */
export function LutFault({ fault }) {
  const { t } = useTranslation("lut");
  if (!fault) return null;
  return (
    <div className="mt-1.5 text-[11px] leading-snug text-amber-400" data-testid="lut-selected-error">
      {fault === "missing" ? t("selectedMissing") : t(`errors.${fault}`, { defaultValue: fault })}
    </div>
  );
}
