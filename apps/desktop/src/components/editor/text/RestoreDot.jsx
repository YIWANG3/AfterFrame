// Beside a control of a template's element: a dot where its field is not as the template has
// it, which puts it back (doc/overrides.js RESTORE_GROUPS). The gold one of the layers panel's
// changed rows (layers/LayerRow.jsx).

import { useTranslation } from "react-i18next";

/** `field`: what the control is called; onRestore(group, button): given the button pressed. */
export default function RestoreDot({ group, field, isShown, onRestore }) {
  const { t } = useTranslation("editor");
  if (!isShown) return null;
  return (
    <button
      type="button"
      data-testid={`restore-${group}`}
      title={t("instance.restoreField", { field })}
      onClick={(event) => onRestore(group, event.currentTarget)}
      // It takes no room of its own: as it comes and goes nothing beside it moves. At a row's
      // end it is in the section's padding.
      className="-my-1 -mr-4 flex h-4 w-4 flex-none items-center justify-center rounded-full transition-colors hover:bg-hover"
    >
      <span className="h-[5px] w-[5px] rounded-full bg-warn" />
    </button>
  );
}
