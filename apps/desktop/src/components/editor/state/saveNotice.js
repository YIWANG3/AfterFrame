// What a save says beside that the file is there (saveDocument's result): one thing, the one
// that matters most, or nothing.

/** { title, message? } for a toast, or null. */
export function saveNotice(saved, t) {
  // The picture is not the edit.
  if (saved?.missing) return { title: t(saved.missingLogos ? "overlay.savedMissingWithLogo" : "overlay.savedMissing", { count: saved.missing }) };
  if (saved?.missingLogos) return { title: t("overlay.savedMissingLogo") };
  if (saved?.unregistered) return { title: t("overlay.savedNotInLibrary") };
  if (saved?.recipe?.stored === false) {
    const { reason } = saved.recipe; // none where the library had the file no more
    return { title: t("overlay.savedWithoutRecipe"), ...(reason && { message: t(`overlay.notStored.${reason}`) }) };
  }
  return null;
}
