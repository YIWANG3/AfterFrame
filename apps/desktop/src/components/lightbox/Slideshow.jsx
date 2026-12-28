import { Pause, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { useTranslation } from "react-i18next";
import { ownsKeys } from "../../ui/layers";
import Tip from "./Tip";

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
      className="flex items-center"
    >
      {/* Add Stop to the left so Play and Pause stay under the same pointer. */}
      {show && (
        <button
          type="button"
          aria-label={t("slideshow.stop")}
          onClick={onClose}
        >
          <Square className="h-3.5 w-3.5 fill-current" />
          <Tip label={t("slideshow.stop")} />
        </button>
      )}
      <button
        type="button"
        aria-label={label}
        onClick={show ? show.toggle : onStart}
      >
        <Icon className={ended ? "h-4 w-4" : "h-4 w-4 fill-current"} />
        <Tip label={label} />
      </button>
    </div>
  );
}
