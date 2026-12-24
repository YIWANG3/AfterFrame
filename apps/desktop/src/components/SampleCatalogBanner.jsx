import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, FolderPlus, RotateCcw, Play } from "lucide-react";
import { shortcutLabel, useShortcuts } from "../shortcuts/store";
import { Button, cx, Z } from "../ui";

const steps = [
  { id: "view" },
  { id: "rate", shortcut: "rating.5" },
  { id: "edit", shortcut: "photo.edit" },
];

function SampleTour({ step, setStep }) {
  const { t } = useTranslation("app");
  useShortcuts();
  const index = steps.findIndex((tip) => tip.id === step);
  const { id, shortcut } = steps[index];
  const key = shortcut && shortcutLabel(shortcut);
  const last = index === steps.length - 1;
  return (
    <section aria-label={t("tour.title")} className="sample-tour flex items-center justify-between gap-3 border-b border-[var(--fill-2)] pb-2.5 pt-1">
      <div className="pl-2" aria-live="polite" aria-atomic="true">
        <h2 className="text-[13px] font-semibold">
          <span className="mr-2 font-normal tabular-nums text-muted">{index + 1} / {steps.length}</span>
          {t(`tour.${id}.title`)}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t(`tour.${id}.${key ? "withKey" : "hint"}`, { key })}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!last && <Button variant="ghost" onClick={() => setStep(null)}>{t("tour.skip")}</Button>}
        {index > 0 && (
          <Button variant="icon" aria-label={t("tour.back")} title={t("tour.back")} onClick={() => setStep(steps[index - 1].id)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
        )}
        <Button variant="ghost" className="gap-1 font-semibold !text-text" onClick={() => setStep(last ? null : steps[index + 1].id)}>
          {t(last ? "tour.done" : "tour.next")}
          {!last && <ChevronRight className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </section>
  );
}

// Reserve space for the tips so every photo stays clickable. When the tour
// ends, return to the usual floating sample notice.
export default function SampleCatalogBanner({ onCreateOwn, onReset, busy = false, galleryReady, step, setStep }) {
  const { t } = useTranslation("app");
  const touring = galleryReady && !!step;

  return (
    <div style={touring ? { zIndex: Z.tour } : undefined} className={cx("sample-catalog-dock pointer-events-none flex justify-center px-4",
      touring ? "order-last my-3 shrink-0" : "absolute inset-x-0 bottom-4 z-20")}>
      <div className={cx("floating-status-card sample-catalog-banner pointer-events-auto max-w-full p-2.5", touring && "w-[780px]")}>
        {touring && <SampleTour step={step} setStep={setStep} />}
        <div className={cx("sample-catalog-controls flex items-center gap-3", touring && "mt-1.5")}>
          <p className="min-w-0 flex-1 pl-2 text-xs leading-5 text-muted">{t(touring ? "tour.sample" : "sample.banner")}</p>
          <div className="catalog-actions flex shrink-0 flex-wrap items-center justify-end gap-1">
            {galleryReady && !touring && (
              <Button onClick={() => setStep(steps[0].id)} disabled={busy} variant="ghost" className="catalog-action">
                <Play className="h-3.5 w-3.5" />
                {t("tour.title")}
              </Button>
            )}
            <Button onClick={onCreateOwn} variant="ghost" className="catalog-action">
              <FolderPlus className="h-3.5 w-3.5" />
              {t("sample.createOwn")}
            </Button>
            <Button onClick={onReset} disabled={busy} variant="ghost" className="catalog-action">
              <RotateCcw className="h-3.5 w-3.5" />
              {t("sample.reset")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
