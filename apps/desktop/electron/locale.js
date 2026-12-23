// The menu and the renderer read the same language synchronously. Only an
// explicit choice is saved, so a new launch can follow a changed OS language.

const SUPPORTED_LOCALES = ["en", "zh-CN"];

function createLocale({ ipcMain, readAppSettings, updateAppSettings, getSystemLanguage, onChange }) {
  const stored = readAppSettings().locale;
  let active = SUPPORTED_LOCALES.includes(stored) ? stored : null;

  // First read is at menu installation, after Electron is ready and before
  // the first window. Resolve once per launch without writing settings.json.
  function current() {
    if (active) return active;
    let language;
    try { language = getSystemLanguage?.(); } catch { /* Fall back to English. */ }
    active = /^zh(?:$|[-_.])/i.test(language) ? "zh-CN" : "en";
    return active;
  }

  async function applyLocale(lng) {
    if (!SUPPORTED_LOCALES.includes(lng)) return current();
    await updateAppSettings((s) => ({ ...s, locale: lng }));
    active = lng;
    onChange?.(active);
    return active;
  }

  ipcMain.on("app:get-locale", (event) => {
    event.returnValue = current();
  });
  ipcMain.handle("app:set-locale", (_event, lng) => applyLocale(lng));

  return { current, applyLocale };
}

module.exports = { createLocale, SUPPORTED_LOCALES };
