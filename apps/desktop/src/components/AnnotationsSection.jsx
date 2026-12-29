// Inspector block showing AI annotations (caption / location / text) and
// the per-asset "Annotate with AI" trigger. Reads from the shared annotation
// store so:
//   - flipping providers in Settings updates the button state instantly
//   - revisiting an already-loaded asset is synchronous (no flicker)

import api from "../api";
import { activeAnnotationProvider } from "../../shared/annotationProviders.mjs";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles, RotateCcw, ChevronRight, Wand2, MapPinOff, Pencil, LoaderCircle } from "lucide-react";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import {
  subscribe,
  getVersion,
  getHasProvider,
  refreshProviders,
  getCachedAnnotation,
  setCachedAnnotation,
  fetchAnnotation as fetchAnnotationFromStore,
} from "./annotation/annotationStore";
import { setCachedTags } from "./annotation/tagStore";
import { chatgptErrorMessage } from "../utils/chatgptError";

function SectionLabel({ title, badge }) {
  return (
    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">
      {title}
      {badge && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-accent/15 px-1 py-px text-[8px] font-semibold tracking-wider text-accent">
          <span className="h-[3px] w-[3px] rounded-full bg-accent" />
          {badge}
        </span>
      )}
    </span>
  );
}

export function Section({ title, badge, action, collapsible = false, defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  // border-t to match Inspector's Section: these render as siblings of the
  // Inspector sections, so a border-b here doubles up with the next section's
  // border-t (last: never fires across the component boundary).
  return (
    <div className="mt-4 border-t border-border/40 pt-3">
      <div className="flex items-center justify-between">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex flex-1 items-center gap-1 text-left"
          >
            <ChevronRight className={`h-3 w-3 shrink-0 text-muted2 transition-transform ${open ? "rotate-90" : ""}`} />
            <SectionLabel title={title} badge={badge} />
          </button>
        ) : (
          <SectionLabel title={title} badge={badge} />
        )}
        {action}
      </div>
      {(!collapsible || open) && <div className="mt-1.5">{children}</div>}
    </div>
  );
}

function ConfidencePill({ value }) {
  if (!Number.isFinite(value)) return null;
  return (
    <span className="ml-1 inline-block rounded-sm bg-app px-1 py-px text-[9px] tabular-nums text-muted2">
      {Math.round(value)}%
    </span>
  );
}

// Subscribe to store version, then pull live values via getters. Snapshot is
// a stable number — React only re-renders when notify() bumps the version.
function useAnnotationState(assetId) {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const cached = getCachedAnnotation(assetId);
  return {
    hp: getHasProvider(),
    ann: cached === undefined ? null : cached,
    known: cached !== undefined,
  };
}

// "2026-10-09T…" → the day, as the app's language writes it.
function formatDay(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : "";
}

export default function AnnotationsSection({
  assetId,
  imagePath,
  onRequestAnnotation,
  onJumpToLocation,
  onLocationChanged,
  onSetLocation, // opens the place picker; none on the web
  setByHand = false, // the user put the photo somewhere: the guess gives way to it
  onAnnotated,
  pushToast,
}) {
  const { t } = useTranslation("annotation");
  const { hp: hasProvider, ann: annotation, known } = useAnnotationState(assetId);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  // "Wrong location?" correction popover: a one-line hint re-runs the
  // annotation with the hint outranking visual inference.
  const [hintOpen, setHintOpen] = useState(false);
  const [hintText, setHintText] = useState("");

  useEffect(() => { setHintOpen(false); setHintText(""); }, [assetId]);

  // Kick off any missing data fetches. Provider probe runs once on mount;
  // annotation fetch runs whenever we land on an assetId we haven't cached.
  useEffect(() => {
    if (hasProvider === null) void refreshProviders();
  }, [hasProvider]);

  useEffect(() => {
    setError(null);
    if (assetId && !known) {
      void fetchAnnotationFromStore(assetId).catch((e) => {
        setError(e?.message || t("loadFailed"));
      });
    }
    // `t` only formats the failure text — a language switch must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId, known]);

  const send = useCallback(async (approval, options) => {
    if (!assetId || !imagePath) return;
    const hint = typeof options.hint === "string" && options.hint.trim() ? options.hint.trim() : null;
    setRunning(true);
    setError(null);
    try {
      const settings = (await api.getAnnotationSettings()) || {};
      const active = activeAnnotationProvider(settings);
      if (!active) {
        throw new Error(t("noProviderError"));
      }
      // The sidecar's adapters: anthropic, chatgpt (the signed-in ChatGPT
      // plan), and openai_compatible, which OpenAI and Google route through
      // (URL inferred at the sidecar).
      const sidecarProvider = active.type === "anthropic" || active.type === "chatgpt" ? active.type : "openai_compatible";
      const result = await api.annotateAsset({
        approval,
        assetId,
        imagePath,
        providerId: active.id,
        provider: sidecarProvider,
        model: active.model,
        baseUrl: active.baseUrl || null,
        languages: settings.languages || ["en", "zh"],
        maxTags: settings.maxTags || 10,
        maxCaptionChars: settings.maxCaptionChars || 200,
        customInstructions: settings.customInstructions || null,
        hint,
      });
      if ((await api.getInfo())?.catalogPath !== approval.catalogPath) return;
      setCachedAnnotation(assetId, result || null);
      // The run's tags join the photo's (TagsSection shows the one list).
      setCachedTags(assetId, result?.tags || []);
      // The description shown may now be the run's caption.
      onAnnotated?.();
      onLocationChanged?.();
      pushToast?.({ title: t("toast.annotatedTitle"), message: t("toast.annotatedMsg"), ttl: 3500 });
    } catch (e) {
      if ((await api.getInfo().catch(() => null))?.catalogPath !== approval.catalogPath) return;
      const msg = /Annotation recipient changed/.test(e?.message) ? t("consent.failed")
        : chatgptErrorMessage(t, e?.message) || t("toast.failedMsg");
      setError(msg);
      pushToast?.({ title: t("toast.failedTitle"), message: msg, ttl: 6000, tone: "error" });
    } finally {
      setRunning(false);
    }
  }, [assetId, imagePath, onAnnotated, onLocationChanged, pushToast, t]);

  function run(options = {}) {
    onRequestAnnotation([assetId], { onlyMissing: !annotation, single: (approval) => send(approval, options) });
  }

  // User veto: null the annotation's location + drop the resolved map point.
  const clearLocation = useCallback(async () => {
    if (!assetId) return;
    try {
      const updated = await api.clearAiLocation(assetId);
      setCachedAnnotation(assetId, updated || null);
      onLocationChanged?.();
      pushToast?.({ title: t("loc.cleared"), ttl: 3500 });
    } catch (e) {
      pushToast?.({ title: t("loc.clearFailed"), message: e?.message || t("toast.failedFallback"), ttl: 5000, tone: "error" });
    }
  }, [assetId, onLocationChanged, pushToast, t]);

  const submitHint = () => {
    const value = hintText.trim();
    setHintOpen(false);
    setHintText("");
    void run(value ? { hint: value } : {});
  };

  // Still unknown (fetch in flight): render a quiet placeholder matching the
  // CTA's footprint. Showing the CTA here would flash "Annotate with AI" for
  // a beat on every already-annotated asset before the fetch resolves.
  if (!known) {
    return (
      <Section title={t("section.ai")}>
        <div className="h-[30px] w-full animate-pulse rounded-md border border-border/30 bg-app" />
        <div className="mt-2 h-[13px] w-3/4 animate-pulse rounded-sm bg-app" />
      </Section>
    );
  }

  // Known to have no annotation: show the CTA.
  if (!annotation) {
    const providerKnown = hasProvider !== null;
    // Desktop-only on this bridge: the section stays visible as a preview of
    // what the desktop app offers; the button opens the download page.
    if (!api.can("annotation")) {
      return (
        <Section title={t("section.ai")}>
          <button
            type="button"
            disabled
            title={t(LOCKED_HINT_KEY, { ns: "common" })}
            className="flex w-full cursor-default items-center justify-center gap-1.5 rounded-md border border-border/40 bg-app px-3 py-1.5 text-[11px] font-medium text-muted2"
          >
            <Sparkles className="h-3 w-3" />
            {t("annotate")}
          </button>
          <div className="mt-2 text-[10px] leading-snug text-muted2">
            {t(LOCKED_HINT_KEY, { ns: "common" })}
          </div>
        </Section>
      );
    }
    const enabled = providerKnown && !running && !!imagePath && !!onRequestAnnotation;
    return (
      <Section title={t("section.ai")}>
        <button
          type="button"
          onClick={() => run()}
          disabled={!enabled}
          title={providerKnown && !hasProvider ? t("configureTip") : undefined}
          className={[
            "flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5",
            "text-[11px] font-medium transition-colors",
            running
                ? "cursor-not-allowed border-accent/40 bg-accent/10 text-accent opacity-60"
                : enabled
                  ? "border-accent/40 bg-accent/10 text-accent hover:bg-accent/20"
                  : "cursor-not-allowed border-border/40 bg-app text-muted2 opacity-60",
          ].join(" ")}
        >
          <Sparkles className="h-3 w-3" />
          {running ? t("annotating") : t("annotate")}
        </button>
        {error && <div className="mt-2 text-[10px] text-error">{error}</div>}
        <div className="mt-2 text-[10px] leading-snug text-muted2">
          {providerKnown && !hasProvider
            ? t("configureHint")
            : t("generatesHint")}
        </div>
      </Section>
    );
  }

  const loc = annotation.location || null;
  const gpsLocation = loc?.source === "exif";
  const hasLoc = loc && !setByHand && (gpsLocation || loc.country || loc.admin1 || loc.locality || loc.region || loc.landmark);

  return (
    <>
      {/* What the last run found that has no field of its own up top (the
          description and tags joined the photo's own, above): when it ran,
          and the text it read in the picture. */}
      <Section
        title={t("section.aiAnalysis")}
        collapsible
        action={
          <button
            type="button"
            onClick={() => run()}
            disabled={running || !imagePath || !onRequestAnnotation || !api.can("annotation")}
            title={!hasProvider ? t("configureTip") : t("reanalyzeTip")}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-muted2 transition-colors hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className={`h-3 w-3 ${running ? "animate-spin" : ""}`} />
            {running ? t("analyzing") : t("analyzeAgain")}
          </button>
        }
      >
        <div className="select-text text-[10px] leading-snug text-muted2" data-testid="annotation-meta">
          {t("analyzedWith", { model: annotation.model || annotation.provider || "AI", date: formatDay(annotation.updated_at || annotation.created_at) })}
        </div>
        <div className="mt-1 text-[10px] leading-snug text-muted2">{t("keepsYours")}</div>
        {annotation.detected_text ? (
          <div className="mt-2">
            <div className="text-[10px] text-muted2">{t("detectedText")}</div>
            <div className="mt-0.5 select-text whitespace-pre-wrap break-words text-[11px] leading-relaxed text-text" data-testid="annotation-detected-text">{annotation.detected_text}</div>
          </div>
        ) : null}
      </Section>

      {hasLoc && (() => {
        // Every row jumps to the same resolved point — the click affordance
        // is the row value itself, mirroring the Inspector's GPS row.
        const locValue = (content) => (onJumpToLocation ? (
          <button
            type="button"
            onClick={() => onJumpToLocation(assetId)}
            title={t("loc.jumpTip")}
            className="flex-1 cursor-pointer select-text text-left text-text transition-colors hover:text-accent"
          >
            {content}
          </button>
        ) : (
          <span className="flex-1 select-text text-text">{content}</span>
        ));
        return (
          <Section
            title={t("section.location")}
            badge={gpsLocation ? "GPS · EXIF" : t("badge.guess")}
            collapsible
            action={!gpsLocation && (
              <div className="relative flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setHintOpen((v) => !v)}
                  disabled={running}
                  title={t("loc.hintTip")}
                  className="rounded p-1 text-muted2 transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
                >
                  {running ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                </button>
                {onSetLocation && (
                  <button
                    type="button"
                    onClick={() => onSetLocation([assetId])}
                    disabled={running}
                    title={t("loc.setTip")}
                    className="rounded p-1 text-muted2 transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
                    data-testid="annotation-set-location"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void clearLocation()}
                  disabled={running}
                  title={t("loc.clearTip")}
                  className="rounded p-1 text-muted2 transition-colors hover:bg-hover hover:text-red-400 disabled:opacity-40"
                >
                  <MapPinOff className="h-3 w-3" />
                </button>
                {hintOpen && (
                  <div className="absolute right-0 top-full z-50 mt-1 w-60 rounded-md border border-border/60 bg-chrome p-2 shadow-overlay">
                    <div className="mb-1 text-[10px] leading-snug text-muted2">{t("loc.hintLabel")}</div>
                    <input
                      autoFocus
                      value={hintText}
                      onChange={(e) => setHintText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") submitHint();
                        else if (e.key === "Escape") { setHintOpen(false); setHintText(""); }
                      }}
                      placeholder={t("loc.hintPlaceholder")}
                      className="w-full rounded-md border border-accent/50 bg-app px-2 py-1 text-[11px] text-text outline-none placeholder:text-muted2"
                    />
                    <div className="mt-1.5 flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => { setHintOpen(false); setHintText(""); }}
                        className="rounded px-1.5 py-0.5 text-[10px] text-muted2 transition-colors hover:bg-hover hover:text-text"
                      >
                        {t("loc.hintCancel")}
                      </button>
                      <button
                        type="button"
                        onClick={submitHint}
                        className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent transition-colors hover:bg-accent/25"
                      >
                        {t("loc.hintRun")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          >
            {gpsLocation && (
              <div className="mb-2 text-[10px] leading-snug text-muted2" data-testid="annotation-gps-location">
                {t("loc.gpsNearby")}
                <div className="mt-1 select-text text-text">{loc.latitude.toFixed(4)}, {loc.longitude.toFixed(4)}</div>
              </div>
            )}
            {loc.country && (
              <div className="flex items-start gap-2 text-[11px]">
                <span className="min-w-[50px] text-muted2">{t("loc.country")}</span>
                {locValue(<>{loc.country}<ConfidencePill value={loc.confidence} /></>)}
              </div>
            )}
            {loc.admin1 && (
              <div className="mt-1 flex items-start gap-2 text-[11px]">
                <span className="min-w-[50px] text-muted2">{t("loc.admin1")}</span>
                {locValue(loc.admin1)}
              </div>
            )}
            {loc.locality && (
              <div className="mt-1 flex items-start gap-2 text-[11px]">
                <span className="min-w-[50px] text-muted2">{t("loc.locality")}</span>
                {locValue(loc.locality)}
              </div>
            )}
            {loc.region && (
              <div className="mt-1 flex items-start gap-2 text-[11px]">
                <span className="min-w-[50px] text-muted2">{t("loc.region")}</span>
                {locValue(loc.region)}
              </div>
            )}
            {loc.landmark && (
              <div className="mt-1 flex items-start gap-2 text-[11px]">
                <span className="min-w-[50px] text-muted2">{t("loc.landmark")}</span>
                {locValue(loc.landmark)}
              </div>
            )}
          </Section>
        );
      })()}

      {error && <div className="mt-2 text-[10px] text-error">{error}</div>}
    </>
  );
}
