// Which photo a version was made from, and the two ways to edit it: from that photo, with every
// step of the edit still there, or the file as it is. One of the two stands out, the one E, the
// pencil and the menu take. The word for what is wrong with either comes later than the row
// (hooks/useEditedFrom.js), so nothing may move for it: the buttons keep their places and sizes.
// An edit that is on a picture made of that photo has the word of that picture, and Relink is
// of it.

import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import useSlowPress from "../../hooks/useSlowPress";
import { cx } from "../../ui";

const NAME = "\u0000"; // where the title has it

// `widest`: the longer label another button has in this place.
function Action({ isPrimary, isBusy, disabled, label, widest, ...props }) {
  return (
    <button
      type="button"
      disabled={disabled || isBusy}
      aria-label={label}
      aria-busy={isBusy || undefined}
      data-primary={isPrimary}
      className={cx(
        "grid h-6 items-center justify-items-center whitespace-nowrap rounded-full px-2.5 text-[11px] font-medium transition disabled:opacity-50",
        isPrimary ? "bg-accent text-accentInk enabled:hover:opacity-90" : "bg-[var(--fill-2)] text-text enabled:hover:bg-[var(--fill-3)]",
      )}
      {...props}
    >
      <span className={cx("col-start-1 row-start-1", isBusy && "invisible")}>{label}</span>
      {widest ? <span className="invisible col-start-1 row-start-1">{widest}</span> : null}
      {isBusy ? <Loader2 className="col-start-1 row-start-1 h-3 w-3 animate-spin" /> : null}
    </button>
  );
}

export default function EditedFrom({ source, state, relinking, onSelect, onEdit, onRelink }) {
  const { t } = useTranslation("inspector");
  const [slow, press] = useSlowPress();
  const { word, via, primary, canEditOriginal, relinks } = state;
  const wordText = word && t(`editedFrom.${word}`, { context: via });
  const name = source.name || t("unknown");
  const [before, after] = t("editedFrom.title", { name: NAME }).split(NAME);
  const edit = (from) => () => void press(from, () => onEdit({ from }));
  // In a narrow panel the name gives way to the word, but not all of it: from there on the
  // word does. Half an em a letter is about the length of the name, of a short one all of it.
  const nameFits = { flexShrink: 99999, minWidth: `min(4rem, ${name.length / 2}em)` };

  return (
    <div className="mt-1.5 text-[12px] leading-[1.4]" data-testid="inspector-edited-from">
      <div className="flex select-text items-center whitespace-pre text-muted">
        {before}
        {source.asset_id ? (
          <button
            type="button"
            className="cursor-pointer select-text truncate text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:decoration-accent/60"
            style={nameFits}
            onClick={() => onSelect?.(source.asset_id)}
            title={name}
            data-testid="inspector-edited-from-original"
          >
            {name}
          </button>
        ) : <span className="truncate text-text" style={nameFits} title={name}>{name}</span>}
        {after}
        {word ? (
          <span className="ml-1.5 min-w-0 truncate rounded bg-warn/15 px-1.5 text-[10.5px] text-warn" title={wordText} data-testid="inspector-edited-from-word">
            {wordText}
          </span>
        ) : null}
      </div>
      {primary ? (
        <div className="mt-1 flex justify-end gap-0.5">
          <Action
            isPrimary={primary === "file"}
            isBusy={slow === "file"}
            label={t("editedFrom.file")}
            onClick={edit("file")}
            data-testid="inspector-edit-file"
          />
          {primary === "relink" ? (
            <Action
              isPrimary
              disabled={relinking}
              label={t(relinking ? "missing.relinking" : "missing.relink")}
              widest={t("editedFrom.original")}
              onClick={() => onRelink(relinks)}
              data-testid="inspector-relink-original"
            />
          ) : (
            <Action
              isPrimary={primary === "original"}
              isBusy={slow === "original"}
              disabled={!canEditOriginal}
              label={t("editedFrom.original")}
              onClick={edit("original")}
              data-testid="inspector-edit-original"
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
