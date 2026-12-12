import { useTranslation } from "react-i18next";
import { FolderSearch, Trash2 } from "lucide-react";
import Button from "../ui/Button";
import Spinner from "../ui/Spinner";

/* The Missing Originals view's two batch actions, floating at the bottom of
   the gallery like the sample-catalog pill. `selected`: how many photos a
   multi-selection holds, which they then act on; 0, every photo of the view.
   `checking`: the view's check of the disk is running (useWorkspace's
   requestMissingSweep, or Remove's own check of its photos): the photos
   shown are the ones last found missing, and the view follows when the
   check is over. The actions wait for it: a file put back is still shown
   until then. They are left out when the view is empty. */
export default function MissingFilesBar({ selected = 0, busy = false, checking = false, onRelink, onRemove }) {
  const { t } = useTranslation("nav");

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
      <div data-testid="missing-files-bar" className="floating-status-card pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 p-2">
        {checking ? (
          <span data-testid="missing-files-checking" className="px-1.5">
            <Spinner className="h-3.5 w-3.5" label={t("missingView.checking")} />
          </span>
        ) : null}
        {onRelink ? (
          <Button type="button" variant="primary" className="gap-1.5" disabled={busy || checking} onClick={onRelink}>
            <FolderSearch className="h-3.5 w-3.5" />
            {selected ? t("missingView.relinkSome", { count: selected }) : t("missingView.relinkAll")}
          </Button>
        ) : null}
        {onRemove ? (
          <Button type="button" variant="soft" className="gap-1.5" disabled={busy || checking} onClick={onRemove}>
            <Trash2 className="h-3.5 w-3.5" />
            {selected ? t("missingView.removeSome", { count: selected }) : t("missingView.removeAll")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
