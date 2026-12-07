// Over a template's element in Properties (U2, 乙 3): one row, the template it is of, Change
// template, which selects the instance (its panel has the templates), and Restore all while
// anything of the template is changed or deleted. Not in the Frame tool, whose panel has the
// templates above.

import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { keyboardFocused } from "../../../ui/layers";

const ROW_BUTTON = "inline-flex h-6 flex-none items-center rounded-md px-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text";

/**
 * @param {object} props
 *   name: the template's name (layerLabels.templateName), or null
 *   changed: whether anything of it is changed or deleted
 *   onSwitch(), onRestoreAll(): the latter one step
 */
export default function TemplateHeader({ name = null, changed = false, onSwitch, onRestoreAll }) {
  const { t } = useTranslation("editor");
  // Restore all pressed from the keys: the button goes with what it did, and the focus goes
  // on to Change template, not to the page (docs/focus-design.md, rule 1).
  const rootRef = useRef(null);
  const switchRef = useRef(null);
  const handOnRef = useRef(false);
  useLayoutEffect(() => {
    if (!handOnRef.current) return;
    handOnRef.current = false;
    if (!rootRef.current?.contains(document.activeElement)) switchRef.current?.focus();
  });
  return (
    <div ref={rootRef} className="flex items-center gap-1 border-b border-border/60 px-4 py-2">
      <span data-testid="instance-header" className="min-w-0 flex-1 truncate text-[11px] text-text" title={name ?? undefined}>{name}</span>
      <button ref={switchRef} type="button" data-testid="instance-switch" onClick={() => onSwitch?.()} className={ROW_BUTTON}>
        {t("instance.switch")}
      </button>
      {changed && (
        <button
          type="button"
          data-testid="instance-restore-all"
          onClick={(event) => {
            handOnRef.current = keyboardFocused(event.currentTarget);
            onRestoreAll?.();
          }}
          className={ROW_BUTTON}
        >
          {t("instance.restoreAll")}
        </button>
      )}
    </div>
  );
}
