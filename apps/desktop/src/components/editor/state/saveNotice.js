// What a save says beside that the file is there (saveDocument's result): one thing, the one
// that matters most, or nothing.

/** { title, message? } for a toast, or null. */
export function saveNotice(saved, t) {
  // The picture is not the edit.
  if (saved?.missing) return { title: t("overlay.savedMissing", { count: saved.missing }) };
  if (saved?.unregistered) return { title: t("overlay.savedNotInLibrary") };
  if (saved?.recipe?.stored === false) return { title: t("overlay.savedWithoutRecipe"), message: t(`overlay.notStored.${saved.recipe.reason}`) };
  return null;
}
