// The row over a panel on the right: what it is of, and at the right what it has of its own
// (`children`). It stands outside whatever a page loads by itself. `onDone`: of a panel whose
// foot has no room for Done (the foot of the others, PanelFooter), its way out is here. `parent`:
// what the panel's own is a part of, { label, title, onOpen }: a template's element is of the
// frame, whose panel that leads back to.

import { useTranslation } from "react-i18next";

export default function PanelHeader({ title, parent = null, onDone = null, children }) {
  const { t } = useTranslation("editor");
  return (
    <div className="flex h-10 flex-none items-center gap-1 pl-4 pr-2" data-panel-header="true">
      {parent && (
        <>
          <button
            type="button"
            data-testid="panel-parent"
            title={parent.title}
            onClick={parent.onOpen}
            className="-ml-1.5 flex-none rounded-md px-1.5 py-0.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-text"
          >
            {parent.label}
          </button>
          <span aria-hidden="true" className="flex-none text-[13px] text-muted2/60">/</span>
        </>
      )}
      <h3 className={`min-w-0 flex-1 truncate text-[13px] font-semibold text-text ${parent ? "pl-1" : ""}`}>{title}</h3>
      {children}
      {onDone && (
        <button
          type="button"
          data-testid="panel-done"
          onClick={(event) => onDone(event.currentTarget)}
          className="flex h-7 flex-none items-center rounded-md px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-text"
        >
          {t("overlay.done")}
        </button>
      )}
    </div>
  );
}
