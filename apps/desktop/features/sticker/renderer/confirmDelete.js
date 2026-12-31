import { confirm } from "../../../src/components/confirm";
import { stickerLabel } from "../../../src/utils/format";

// Asks before a sticker is deleted, in the Stickers view as in the editor's library: the
// question, and under it which one. `t` is the sticker module's.
export function confirmStickerDelete(t, sticker) {
  // A name can have line breaks of its own.
  const [title, ...name] = t("deleteConfirm", { label: stickerLabel(sticker) }).split("\n");
  return confirm({ title, message: name.join("\n"), confirmLabel: t("delete"), cancelLabel: t("common:actions.cancel"), danger: true });
}
