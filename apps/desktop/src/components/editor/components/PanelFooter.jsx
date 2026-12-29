// The foot of a panel the rail opens: Reset, where there is something of it to reset, what it has
// of its own (`children`), and Done, its way out, as a second press of its button on the rail
// is. 49 px high with its line, which the corner's cards stand over (CornerCards).

import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import FooterButton from "./FooterButton";

/**
 * @param {object} props
 *   onReset(), canReset: with none there is no Reset
 *   onDone(button), canDone; doneTestId
 */
export default function PanelFooter({ onReset = null, canReset = true, onDone, canDone = true, doneTestId = "panel-done", children }) {
  const { t } = useTranslation("editor");
  return (
    <div className="flex flex-none items-center gap-1 border-t border-border/60 px-3 py-2">
      {onReset && <FooterButton icon={RotateCcw} label={t("overlay.reset")} onClick={onReset} disabled={!canReset} testId="panel-reset" />}
      {children}
      <div className="flex-1" />
      <FooterButton label={t("overlay.done")} onClick={(event) => onDone(event.currentTarget)} disabled={!canDone} primary testId={doneTestId} />
    </div>
  );
}
