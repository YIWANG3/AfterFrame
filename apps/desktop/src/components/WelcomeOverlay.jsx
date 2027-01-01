import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Languages, Loader2 } from "lucide-react";
import ChalkArt from "./ChalkArt";
import { chooseLanguage, SUPPORTED_LOCALES } from "../i18n";
import { Button, Z } from "../ui";
import WebLanguageSwitch from "./WebLanguageSwitch";
import useDismiss from "../ui/useDismiss";

function WelcomeLanguage({ disabled }) {
  const { t, i18n } = useTranslation("app");
  const wrapper = useRef(null);
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useDismiss(wrapper, (event) => {
    setOpen(false);
    if (event?.key === "Escape") trigger.current?.focus();
  }, { enabled: open, z: Z.dropdown });

  async function select(locale) {
    setOpen(false);
    trigger.current?.focus();
    setSaving(true);
    setFailed(false);
    try {
      await chooseLanguage(locale);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  function moveFocus(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.children);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    items[(items.indexOf(event.target) + delta + items.length) % items.length].focus();
  }

  return (
    <div ref={wrapper} className="relative" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <Button ref={trigger} variant="ghost" className="gap-1.5" aria-haspopup="menu" aria-expanded={open}
        onClick={() => { if (!saving) setOpen(!open); }} disabled={disabled} aria-disabled={disabled || saving}>
        <Languages className="h-4 w-4" />
        {t("setup.language")}
      </Button>
      {open && (
        <div role="menu" aria-label={t("setup.language")} onKeyDown={moveFocus} style={{ zIndex: Z.dropdown }}
          className="motion-popover absolute left-1/2 top-full mt-1 w-36 -translate-x-1/2 rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay">
          {SUPPORTED_LOCALES.map((locale) => {
            const selected = locale === i18n.language;
            return (
              <button key={locale} type="button" role="menuitemradio" aria-checked={selected} lang={locale}
                autoFocus={selected} tabIndex={-1} onClick={() => select(locale)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12px] text-text hover:bg-hover focus-visible:bg-hover">
                <span className="w-3.5">{selected && <Check className="h-4 w-4" />}</span>
                {t(`setup.languages.${locale}`)}
              </button>
            );
          })}
        </div>
      )}
      {failed && <p role="alert" className="mt-1 text-[12px] text-rose-500">{t("setup.saveFailed")}</p>}
    </div>
  );
}

// After setup, a closed or unavailable catalog still leaves the usual
// gallery welcome, with the sidebar and menu reachable. `compact`: the sidebar,
// and the web build's language switch at its foot, is in a closed drawer.
export default function WelcomeOverlay({ onSetup, onCreate, onOpen, onHistory, onSample, sampleBusy = false, web = false, compact = false }) {
  const { t } = useTranslation("app");

  return (
    <div data-testid="welcome" className="chalk flex h-full w-full items-center justify-center overflow-y-auto px-6">
      <div className="my-auto flex w-[480px] max-w-full flex-col items-center py-6 text-center">
        <ChalkArt name="box" className="h-[196px] w-auto max-w-full" />
        <h1 className="chalk-title mt-4 text-[30px] leading-tight text-text">{t(web ? "welcome.title" : "welcome.none")}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{t(web ? "welcome.webSubtitle" : "welcome.noneHint")}</p>

        <div className="catalog-actions welcome-actions mt-6 flex flex-wrap justify-center gap-2.5">
          {!web && <>
            <Button variant="primary" className="catalog-action" onClick={onCreate}>{t("welcome.create")}</Button>
            <Button className="catalog-action" onClick={onOpen}>{t("welcome.open")}</Button>
          </>}
          <Button variant={web ? "primary" : "secondary"} className="catalog-action" onClick={onSample} disabled={sampleBusy}>
            {sampleBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t(sampleBusy ? "welcome.sampleLoading" : "welcome.sample")}
          </Button>
        </div>

        {web ? <>
          {compact && <div className="mt-3"><WebLanguageSwitch /></div>}
          <p className="mt-6 text-balance text-[11px] leading-relaxed text-muted2">{t("welcome.webExplainer")}</p>
        </> : (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button variant="ghost" onClick={onHistory}>{t("history.title")}</Button>
            <WelcomeLanguage disabled={sampleBusy} />
            {onSetup && (
              <Button variant="ghost" onClick={onSetup} disabled={sampleBusy}>
                {t("welcome.setup")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
