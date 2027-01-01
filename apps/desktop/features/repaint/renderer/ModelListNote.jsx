import { useTranslation } from "react-i18next";
import cx from "../../../src/ui/cx";

const REASONS = new Set(["noKey", "key", "refused", "elsewhere", "offline", "noList", "none", "notSaved"]);

/** Why a provider's list of models couldn't be updated. `listing` is what preferences.js has of it. */
export default function ModelListNote({ listing, className }) {
  const { t } = useTranslation("repaint");
  if (!listing || listing.busy) return null;
  const { reason, status, address } = listing;
  return (
    <div role="status" className={cx("text-[11px] leading-4 text-muted2", className)}>
      {REASONS.has(reason) ? t("listFailedWhy", { why: t(`listFailedReason.${reason}`, { status, address }) }) : t("listFailed")}
    </div>
  );
}
