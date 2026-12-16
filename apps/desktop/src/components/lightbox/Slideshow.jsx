import { Pause, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { useTranslation } from "react-i18next";
import { ownsKeys } from "../../ui/layers";

const DISPLAY_MS = 4000;
const LOAD_TIMEOUT_MS = 15000;

// Start counting once the picture is visible. Another slide, an image
// retry or a pause cancels the previous deadline.
export function useSlideTimer({ show, assetId, loadState, layer, root }) {
  // Even the last fallback has to load successfully before we can stop.
  const watching = show?.state === "playing" || (show?.state === "ended" && loadState !== "ready");
  const expire = useEffectEvent((id, state) => {
    if (!watching || id !== assetId || state !== loadState || root.current?.inert) return;
    if (!ownsKeys(layer) || document.hidden) show.pause();
    else show.advance(state !== "ready");
  });
  const pause = useEffectEvent(() => show?.pause());

  useEffect(() => {
    if (!watching) return;
    const delay = loadState === "ready" ? DISPLAY_MS : loadState === "error" ? 600 : LOAD_TIMEOUT_MS;
    const timer = setTimeout(() => expire(assetId, loadState), delay);
    const onVisibilityChange = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [watching, assetId, loadState]);
}

export default function Slideshow({ show, onStart, onClose }) {
  const { t } = useTranslation("nav");
  const playing = show?.state === "playing";
  const ended = show?.state === "ended";
  const Icon = playing ? Pause : ended ? RotateCcw : Play;
  const label = !show ? t("slideshow.start") : playing ? t("slideshow.pause")
    : ended ? t("slideshow.replay") : t("slideshow.resume");
  return (
    <div
      role="group"
      aria-label={t("slideshow.name")}
      className="pointer-events-auto flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-black/40 p-0.5 text-white"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium hover:bg-white/15"
        title={label}
        aria-label={label}
        onClick={show ? show.toggle : onStart}
      >
        <Icon className="h-3.5 w-3.5" />
        <span className="max-[360px]:sr-only">{show ? label : t("slideshow.name")}</span>
      </button>
      {show && (
        <button
          type="button"
          className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/15"
          aria-label={t("slideshow.stop")}
          title={t("slideshow.stop")}
          onClick={onClose}
        >
          <Square className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
