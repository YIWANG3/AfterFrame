import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import api from "../api";
import { chooseLanguage, SUPPORTED_LOCALES } from "../i18n";
import { Button, Toggle } from "../ui";
import { useLayer } from "../ui/layers";
import ChalkArt from "./ChalkArt";

const appearances = [
  ["dark", "general.themeDark"],
  ["light", "general.themeLight"],
  ["system", "general.themeSystem"],
];

function ChoiceRow({ label, children }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center justify-between gap-x-4 text-[13px]">
      <span className="font-medium">{label}</span>
      <div className="flex flex-wrap items-center gap-x-5">{children}</div>
    </div>
  );
}

function Choice({ name, value, selected, onChange, onReselect, children }) {
  return (
    <label className="relative flex min-h-10 items-center">
      <input
        type="radio"
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
        name={name}
        value={value}
        checked={selected}
        onChange={() => onChange(value)}
        onClick={selected ? onReselect : undefined}
      />
      <span className="first-run-choice whitespace-nowrap py-1.5 text-muted transition-colors peer-hover:text-text peer-checked:text-text peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
        {children}
      </span>
    </label>
  );
}

// One screen, no required fields. Changes take effect as in Settings, and
// only a catalog action (or Skip) leaves this screen.
export default function FirstRunSetup({ theme, setTheme, settingsOpen, onCreate, onOpen, onSample, onSkip }) {
  const { t, i18n } = useTranslation("app");
  const { t: settings } = useTranslation("settings");
  const [generateHd, setGenerateHd] = useState(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  useLayer(true, { kind: "surface", name: "setup", z: 0, onEscape: pending ? null : onSkip });

  // The Settings shortcut stays available. Read back a change made there.
  useEffect(() => {
    if (settingsOpen) return;
    let active = true;
    api.getPreviewSettings().then((prefs) => {
      if (active) setGenerateHd(prefs.generateHd === true);
    }).catch(() => { if (active) setError("setup.readFailed"); });
    return () => { active = false; };
  }, [settingsOpen]);

  async function run(kind, action) {
    if (pending) return;
    setPending(kind);
    setError(null);
    try {
      await action();
    } catch {
      setError(kind === "save" ? "setup.saveFailed" : "setup.catalogFailed");
    } finally {
      setPending(null);
    }
  }

  const changeLanguage = (locale) => run("save", () => chooseLanguage(locale));
  const changeHd = (next) => run("save", async () => {
    const saved = await api.savePreviewSettings({ generateHd: next });
    setGenerateHd(saved.generateHd === true);
  });

  return (
    <main className="first-run chalk" aria-labelledby="setup-title">
      <div className="first-run-art" aria-hidden="true">
        <ChalkArt name="river" className="first-run-river" />
        <ChalkArt name="boat" className="first-run-boat" />
        <ChalkArt name="moon" className="first-run-moon" />
      </div>
      <div className="first-run-column">
        <div className="first-run-words">
          <div className="app-wordmark text-[22px] leading-8">AfterFrame</div>
          <h1 id="setup-title" className="chalk-title first-run-title">{t("setup.title")}</h1>
          <p className="mt-2.5 text-[14px] leading-[21px] text-muted">{t("setup.subtitle")}</p>

          <div className="first-run-actions catalog-actions welcome-actions flex flex-wrap gap-2">
            <Button variant="primary" className="catalog-action" disabled={!!pending} onClick={() => run("sample", onSample)}>
              {pending === "sample" && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(pending === "sample" ? "welcome.sampleLoading" : "welcome.sample")}
            </Button>
            <Button className="catalog-action" disabled={!!pending} onClick={() => run("create", onCreate)}>{t("welcome.create")}</Button>
            <Button className="catalog-action" disabled={!!pending} onClick={() => run("open", onOpen)}>{t("welcome.open")}</Button>
          </div>
          {error && <p role="alert" className="mt-3 text-xs text-error">{t(error)}</p>}

          <fieldset className="first-run-choices" disabled={!!pending && pending !== "save"}>
            <ChoiceRow label={t("setup.language")}>
              {SUPPORTED_LOCALES.map((locale) => (
                <Choice key={locale} name="language" value={locale} selected={i18n.language === locale}
                  onChange={changeLanguage} onReselect={() => changeLanguage(locale)}>
                  <span lang={locale}>{t(`setup.languages.${locale}`)}</span>
                </Choice>
              ))}
            </ChoiceRow>
            <ChoiceRow label={settings("general.theme")}>
              {appearances.map(([value, key]) => (
                <Choice key={value} name="appearance" value={value} selected={theme === value} onChange={setTheme}>
                  {settings(key)}
                </Choice>
              ))}
            </ChoiceRow>
          </fieldset>
          <div className="mt-2 flex items-center justify-between gap-5">
            <div>
              <div className="text-[13px] font-medium">{t("setup.hd")}</div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("setup.hdHint")}</p>
            </div>
            <div className="shrink-0">
              <Toggle label={t("setup.hd")} on={generateHd} disabled={generateHd === null || !!pending} onChange={changeHd} />
            </div>
          </div>
        </div>
      </div>
      <Button variant="ghost" className="first-run-skip" disabled={!!pending} onClick={onSkip}>{t("setup.skip")}</Button>
    </main>
  );
}
