// The row over a page of the right-hand panel, and over Split: the way back, its name, and at
// the right what the page has of its own (`children`). It stands outside whatever the page
// loads by itself, so that a page opened from the keys has a place for the focus at once.

import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { Button } from "../../../ui";

/** onBack is given the button, for the editor to tell a press of the keys from a click. */
export default function PanelHeader({ title, onBack, children }) {
  const { t } = useTranslation("editor");
  return (
    <div className="flex h-10 flex-none items-center gap-1 px-2">
      <Button
        variant="icon"
        size="sm"
        className="flex-none"
        data-testid="panel-back"
        title={t("panel.back")}
        aria-label={t("panel.back")}
        onClick={(event) => onBack(event.currentTarget)}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-text">{title}</h3>
      {children}
    </div>
  );
}
