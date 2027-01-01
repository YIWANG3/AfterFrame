import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, FolderPlus, RotateCcw, Play } from "lucide-react";
import { TOUR_STEPS } from "../hooks/useSampleTour";
import { shortcutLabel, useShortcuts } from "../shortcuts/store";
import { Button, Z } from "../ui";
import ChalkArt from "./ChalkArt";
import { useCornerAbove } from "./CornerCards";

const SHORTCUTS = { rate: "rating.5", edit: "photo.edit" };

function SampleTour({ step, setStep, onCreateOwn }) {
  const { t } = useTranslation("app");
  useShortcuts();
  const index = TOUR_STEPS.indexOf(step);
  const key = SHORTCUTS[step] && shortcutLabel(SHORTCUTS[step]);
  const last = index === TOUR_STEPS.length - 1;
  return (
    <section aria-label={t("tour.title")} className="sample-tour">
      <div className="sample-tour-art"><ChalkArt name={step} /></div>
      <div className="min-w-0 flex-1" aria-live="polite" aria-atomic="true">
        <div className="text-[12px] leading-4 tabular-nums text-muted2">{index + 1} / {TOUR_STEPS.length}</div>
        <h2 className="chalk-title mt-0.5 text-[20px] leading-[26px]">{t(`tour.${step}.title`)}</h2>
        <p className="mt-1 text-balance text-[13px] leading-5 text-muted">{t(`tour.${step}.${key ? "withKey" : "hint"}`, { key })}</p>
      </div>
      <div className="sample-tour-go">
        <Button variant="ghost" onClick={() => setStep(null)}>{t(last ? "tour.stay" : "tour.skip")}</Button>
        {index > 0 && (
          <Button variant="icon" aria-label={t("tour.back")} title={t("tour.back")} onClick={() => setStep(TOUR_STEPS[index - 1])}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
        )}
        <Button variant="primary" onClick={last ? onCreateOwn : () => setStep(TOUR_STEPS[index + 1])}>
          {t(last ? "sample.createOwn" : "tour.next")}
        </Button>
      </div>
    </section>
  );
}

// Reserve space for the tips so every photo stays clickable. When the tour
// ends, return to the usual floating sample notice.
export default function SampleCatalogBanner({ onCreateOwn, onReset, busy = false, galleryReady, touring, step, setStep }) {
  const { t } = useTranslation("app");
  const tips = useRef(null);
  useCornerAbove(tips, !!touring);

  if (touring) {
    return (
      <div style={{ zIndex: Z.tour }} className="sample-catalog-dock sample-tour-dock pointer-events-none order-last my-3 flex shrink-0 justify-center px-4">
        <div ref={tips} className="floating-status-card sample-catalog-banner chalk pointer-events-auto w-[668px] max-w-full">
          <SampleTour step={step} setStep={setStep} onCreateOwn={onCreateOwn} />
        </div>
      </div>
    );
  }
  return (
    <div className="sample-catalog-dock pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
      <div className="floating-status-card sample-catalog-banner pointer-events-auto max-w-full p-2.5">
        <div className="sample-catalog-controls flex items-center gap-3">
          <p className="min-w-0 flex-1 pl-2 text-xs leading-5 text-muted">{t("sample.banner")}</p>
          <div className="catalog-actions flex shrink-0 flex-wrap items-center justify-end gap-1">
            {galleryReady && (
              <Button onClick={() => setStep(TOUR_STEPS[0])} disabled={busy} variant="ghost" className="catalog-action">
                <Play className="h-4 w-4" />
                {t("tour.title")}
              </Button>
            )}
            <Button onClick={onCreateOwn} variant="ghost" className="catalog-action">
              <FolderPlus className="h-4 w-4" />
              {t("sample.createOwn")}
            </Button>
            <Button onClick={onReset} disabled={busy} variant="ghost" className="catalog-action">
              <RotateCcw className="h-4 w-4" />
              {t("sample.reset")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
