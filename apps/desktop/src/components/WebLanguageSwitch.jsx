// The web build's language switch: the other language by its own name, as in
// the site's header. The desktop app has Settings and the welcome page's menu;
// in a browser nothing on the page opens Settings.
import { useTranslation } from "react-i18next";
import { Languages } from "lucide-react";
import { chooseLanguage, SUPPORTED_LOCALES } from "../i18n";

export default function WebLanguageSwitch() {
  const { t, i18n } = useTranslation("common");
  const other = SUPPORTED_LOCALES.find((locale) => locale !== i18n.language);
  return (
    <button
      type="button"
      lang={other}
      onClick={() => chooseLanguage(other)}
      data-testid="language-switch"
      className="flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[12px] text-muted2 transition-colors hover:bg-hover hover:text-text"
    >
      <Languages className="h-4 w-4 shrink-0" />
      {t(`language.${other}`)}
    </button>
  );
}
