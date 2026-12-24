import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, Loader2, Monitor, Moon, Sun } from "lucide-react";
import api from "../api";
import { SUPPORTED_LOCALES } from "../i18n";
import { Button, Toggle } from "../ui";
import { useLayer } from "../ui/layers";
import SampleCarousel from "./SampleCarousel";
import logo from "../assets/logo.png";

const appearances = [
  ["dark", Moon, "general.themeDark"],
  ["light", Sun, "general.themeLight"],
  ["system", Monitor, "general.themeSystem"],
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
      <span className="flex items-center gap-1.5 whitespace-nowrap border-b border-transparent py-1.5 font-medium text-muted transition-colors peer-hover:text-text peer-checked:border-current peer-checked:text-text peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
        {children}
      </span>
    </label>
  );
}

// One screen, no required fields. Changes take effect as in Settings, and
// only a catalog action (or Skip) leaves this screen.
export default function FirstRunSetup({ samplePhotosDir, theme, setTheme, settingsOpen, onCreate, onOpen, onSample, onSkip }) {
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

  const changeLanguage = (locale) => run("save", async () => {
    const applied = await api.setLocale(locale);
    await i18n.changeLanguage(applied);
  });
  const changeHd = (next) => run("save", async () => {
    const saved = await api.savePreviewSettings({ generateHd: next });
    setGenerateHd(saved.generateHd === true);
  });

  return (
    <main className="first-run flex h-full p-2" aria-labelledby="setup-title">
      <SampleCarousel directory={samplePhotosDir} suspended={settingsOpen || !!pending} />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-7">
        <div className="mx-auto my-auto w-full max-w-[420px] py-8">
          <div className="flex items-center justify-between">
            <img src={logo} alt="" className="-ml-1 h-16 w-16" />
            <Button variant="ghost" disabled={!!pending} onClick={onSkip}>{t("setup.skip")}</Button>
          </div>
          <h1 id="setup-title" className="mt-4 text-[26px] font-semibold tracking-tight">{t("welcome.title")}</h1>
          <p className="mt-1.5 text-[13px] leading-5 text-muted">{t("setup.hint")}</p>

          <fieldset className="mt-8 space-y-4" disabled={!!pending && pending !== "save"}>
            <ChoiceRow label={t("setup.language")}>
              {SUPPORTED_LOCALES.map((locale) => (
                <Choice key={locale} name="language" value={locale} selected={i18n.language === locale}
                  onChange={changeLanguage} onReselect={() => changeLanguage(locale)}>
                  <span lang={locale}>{t(`setup.languages.${locale}`)}</span>
                </Choice>
              ))}
            </ChoiceRow>
            <ChoiceRow label={settings("general.theme")}>
              {appearances.map(([value, Icon, key]) => (
                <Choice key={value} name="appearance" value={value} selected={theme === value} onChange={setTheme}>
                  <Icon className="h-4 w-4 shrink-0" />
                  {settings(key)}
                </Choice>
              ))}
            </ChoiceRow>
          </fieldset>
          <div className="mt-6 flex items-center justify-between gap-5">
            <div>
              <div className="text-[13px] font-medium">{t("setup.hd")}</div>
              <p className="mt-1 text-balance text-xs leading-relaxed text-muted">{t("setup.hdHint")}</p>
            </div>
            <div className="shrink-0">
              <Toggle label={t("setup.hd")} on={generateHd} disabled={generateHd === null || !!pending} onChange={changeHd} />
            </div>
          </div>

          <div className="mt-8 border-t border-[var(--fill-2)] pt-5">
            <button type="button" className="group flex min-h-10 items-center gap-2 text-[15px] font-semibold"
              disabled={!!pending} onClick={() => run("sample", onSample)}>
              {t(pending === "sample" ? "welcome.sampleLoading" : "welcome.sample")}
              {pending === "sample"
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <ArrowRight className="h-4 w-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />}
            </button>
            <p className="text-[13px] leading-5 text-muted">{t("setup.sampleHint")}</p>
            <div className="mt-4 flex items-center gap-4 text-[13px] text-muted">
              <button type="button" disabled={!!pending} className="min-h-10 hover:text-text hover:underline underline-offset-4"
                onClick={() => run("create", onCreate)}>{t("welcome.create")}</button>
              <span className="h-3 w-px bg-[var(--fill-3)]" />
              <button type="button" disabled={!!pending} className="min-h-10 hover:text-text hover:underline underline-offset-4"
                onClick={() => run("open", onOpen)}>{t("welcome.open")}</button>
            </div>
          </div>
          {error && <p role="alert" className="mt-3 text-xs text-error">{t(error)}</p>}
        </div>
      </div>
    </main>
  );
}
