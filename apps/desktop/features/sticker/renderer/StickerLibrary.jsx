// The sticker library in the editor's right card: a search, and the stickers, each with its
// name, star and delete under it, always there. Where it is given `onPick`, a press on a
// sticker gives it. The list scrolls under the search, in the height its column has left.

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Star, Trash2 } from "lucide-react";
import api from "../../../src/api";
import { confirm } from "../../../src/components/confirm";
import { TextInput } from "../../../src/ui";
import { localFileUrl, stickerLabel } from "../../../src/utils/format";

/**
 * @param {object} props
 *   onPick(sticker): a press on one; without it they are only shown
 *   onEscape(): Escape in the search, which the editor leaves to its fields
 *   added: a sticker saved while the list is shown: at once the first in it, and lit for as
 *     long as it is given
 */
export default function StickerLibrary({ onPick = null, onEscape = null, added = null }) {
  const { t } = useTranslation("sticker");
  const [stickers, setStickers] = useState(null); // null: not read yet
  const [query, setQuery] = useState("");

  const refresh = useCallback(async () => {
    try {
      setStickers((await api.stickerList()) || []);
    } catch (err) {
      console.error("[StickerLibrary] list failed", err);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (added) setStickers((list) => [added, ...(list ?? []).filter((s) => s.id !== added.id)]);
  }, [added]);

  async function star(sticker) {
    await api.stickerToggleStar(sticker.id);
    refresh();
  }
  async function remove(sticker) {
    // The question, and under it which one.
    const [title, message] = t("deleteConfirm", { label: stickerLabel(sticker) }).split("\n");
    const ok = await confirm({ title, message, confirmLabel: t("delete"), cancelLabel: t("common:actions.cancel"), danger: true });
    if (!ok) return;
    await api.stickerDelete(sticker.id);
    refresh();
  }

  const looked = query.trim();
  const found = (stickers ?? []).filter((s) => [stickerLabel(s), s.sourceLabel ?? ""].some((name) => name.toLowerCase().includes(looked.toLowerCase())));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pb-2">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-[9px] uppercase tracking-wider text-muted3">{t("library")}</h4>
          {stickers && <span className="text-[10px] text-muted3">{t("inLibrary", { count: stickers.length })}</span>}
        </div>
        <TextInput
          size="md"
          leading={<Search className="h-3.5 w-3.5" />}
          value={query}
          onChange={setQuery}
          onKeyDown={onEscape ? (event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onEscape();
          } : undefined}
          placeholder={t("search")}
          className="w-full"
        />
      </div>
      {/* The room at the top is for the ring of a cell. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-1">
        {stickers?.length === 0 && (
          <div className="rounded-lg bg-[var(--fill)] px-4 py-6 text-center text-[11px] leading-relaxed text-muted2">
            {onPick ? t("editor:text.noStickers") : (
              <>
                <div className="mb-1.5 text-[12px] text-text">{t("noStickers")}</div>
                {t("emptyHint")}
              </>
            )}
          </div>
        )}
        {stickers?.length > 0 && found.length === 0 && (
          <div className="py-6 text-center text-[11px] text-muted2 [overflow-wrap:anywhere]">{t("view.noMatch", { query: looked })}</div>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          {found.map((s) => (
            <StickerCell key={s.id} sticker={s} isLit={s.id === added?.id} onPick={onPick} onStar={star} onDelete={remove} />
          ))}
        </div>
      </div>
    </div>
  );
}

const SMALL_BUTTON = "flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text";

function StickerCell({ sticker, isLit, onPick, onStar, onDelete }) {
  const { t } = useTranslation("sticker");
  const label = stickerLabel(sticker);
  const tile = [
    "block aspect-square w-full overflow-hidden rounded-app border bg-checker transition-colors",
    isLit
      ? "border-[rgb(var(--accent-color))] ring-2 ring-[rgb(var(--accent-color))]"
      : "border-border hover:border-[rgb(var(--accent-color))]",
  ].join(" ");
  const picture = <img src={localFileUrl(sticker.thumbPath || sticker.path)} alt="" className="h-full w-full object-contain" draggable={false} />;
  return (
    <div className="min-w-0" title={label}>
      {onPick
        ? <button type="button" data-testid="sticker-item" aria-label={label} onClick={() => onPick(sticker)} className={tile}>{picture}</button>
        : <div className={tile}>{picture}</div>}
      <div className="mt-0.5 flex items-center pl-0.5">
        <div className="min-w-0 flex-1 truncate text-[9px] text-muted2">{label}</div>
        <button type="button" data-testid="sticker-star" title={sticker.starred ? t("unstar") : t("star")} onClick={() => onStar(sticker)} className={SMALL_BUTTON}>
          <Star className={`h-3 w-3 ${sticker.starred ? "fill-[rgb(var(--accent-color))] text-[rgb(var(--accent-color))]" : ""}`} />
        </button>
        <button type="button" data-testid="sticker-delete" title={t("delete")} onClick={() => onDelete(sticker)} className={SMALL_BUTTON}>
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
