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
        // Less at the sides in the narrowest panel, where the two in English just fit.
        "grid h-6 items-center justify-items-center whitespace-nowrap rounded-full px-[min(3.5%,10px)] text-[11px] font-medium transition disabled:opacity-40 aria-busy:!opacity-70",
        isPrimary ? "bg-[var(--fill-3)] text-text enabled:hover:opacity-80" : "bg-[var(--fill)] text-muted enabled:hover:bg-[var(--fill-2)] enabled:hover:text-text",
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
  const edit = (from) => () => void press(from, () => onEdit({ from }));
  // The name gives way to the word, but not all of it: from there on the word does. Half an em
  // a letter is about the length of the name, of a short one all of it.
  const nameFits = { flexShrink: 99999, minWidth: `min(3.5rem, ${name.length / 2}em)` };

  return (
    <div className="mt-1 text-[12px] leading-[1.4]" data-testid="inspector-edited-from">
      <div className="flex select-text flex-wrap whitespace-pre text-muted">
        <span className="pr-[3px]">{`${t("editedFrom.title")} `}</span>
        {/* As wide as a long word and the least of a name (its ::before), whatever is in it: in a
            panel too narrow for that, all of them have the name on a line of its own. */}
        <div
          data-long-word={t("editedFrom.notInLibrary")}
          className="max-w-full flex-auto before:invisible before:block before:h-0 before:overflow-hidden before:pl-[calc(3.5rem+18px)] before:text-[10.5px] before:content-[attr(data-long-word)]"
        >
          <div className="flex w-0 min-w-full items-center gap-1.5">
            {source.asset_id ? (
              <button
                type="button"
                className="cursor-pointer select-text truncate text-text underline-offset-2 hover:underline"
                style={nameFits}
                onClick={() => onSelect?.(source.asset_id)}
                title={name}
                data-testid="inspector-edited-from-original"
              >
                {name}
              </button>
            ) : <span className="truncate text-text" style={nameFits} title={name}>{name}</span>}
            {word ? (
              <span className="min-w-0 truncate rounded bg-warn/15 px-1.5 text-[10.5px] text-warn" title={wordText} data-testid="inspector-edited-from-word">
                {wordText}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      {primary ? (
        <div className="mt-2 flex gap-1.5">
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
          <Action
            isPrimary={primary === "file"}
            isBusy={slow === "file"}
            label={t("editedFrom.file")}
            onClick={edit("file")}
            data-testid="inspector-edit-file"
          />
        </div>
      ) : null}
    </div>
  );
}
