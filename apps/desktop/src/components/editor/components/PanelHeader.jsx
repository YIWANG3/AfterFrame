// The row over a panel on the right: what it is of, and at the right what it has of its own
// (`children`). It stands outside whatever a page loads by itself. `onDone`: of a panel whose
// foot has no room for Done (the foot of the others, PanelFooter), its way out is here. `parent`:
// what the panel's own is a part of, { label, onOpen }: a template's element is of the frame,
// whose panel the arrow before the title leads back to.

import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { Button } from "../../../ui";

export default function PanelHeader({ title, parent = null, onDone = null, children }) {
  const { t } = useTranslation("editor");
  return (
    <div className="flex h-10 flex-none items-center gap-1 pl-4 pr-2" data-panel-header="true">
      {parent && (
        <Button
          data-testid="panel-parent"
          title={parent.label}
          aria-label={parent.label}
          onClick={parent.onOpen}
          variant="icon"
          size="xs"
          className="-ml-2 flex-none"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
      )}
      <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-text">{title}</h3>
      {children}
      {onDone && (
        <Button
          data-testid="panel-done"
          onClick={(event) => onDone(event.currentTarget)}
          variant="ghost"
          size="sm"
          className="flex-none"
        >
          {t("overlay.done")}
        </Button>
      )}
    </div>
  );
}
