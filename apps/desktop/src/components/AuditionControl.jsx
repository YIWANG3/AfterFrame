import { useTranslation } from "react-i18next";
import { Pause, Play } from "lucide-react";
import { auditionAudio, useAuditionStatus } from "./audioAudition";

// The round play / pause mark drawn over a track's cover. Visual only: the
// caller decides what is clickable.
export function AuditionGlyph({ status, size = "md" }) {
  const Icon = status === "playing" ? Pause : Play;
  return (
    <span aria-hidden="true" data-audition-glyph={size} data-state={status || undefined} className="audition-glyph">
      <Icon className={status === "playing" ? "" : "audition-glyph-play"} fill="currentColor" strokeWidth={1.5} />
    </span>
  );
}

// Three bars that dance while this track sounds and rest while it is paused.
export function NowPlayingBars({ status }) {
  if (!status) return null;
  return (
    <span aria-hidden="true" data-now-playing={status} className="now-playing-bars">
      <i /><i /><i />
    </span>
  );
}

// Over a cover: hidden until the pointer is over it (`.group`), kept in view
// while this track is the one in the player. A span, because gallery cards
// are buttons already; it stops its clicks so a double-click doesn't also
// reach the card's own double-click, which auditions the same track again.
export function AuditionButton({ item, size = "md", className = "", onAudition }) {
  const { t } = useTranslation("nav");
  const status = useAuditionStatus(item.asset_id);
  const name = item.image_metadata?.title || item.stem || "";
  return (
    <span
      role="button"
      tabIndex={-1}
      data-audition-button=""
      data-state={status || undefined}
      aria-label={t(status === "playing" ? "audio.pauseTrack" : "audio.playTrack", { name })}
      className={`audition-button ${className}`}
      onClick={(event) => {
        if (event.detail > 1) {
          event.stopPropagation();
          return;
        }
        if (onAudition) onAudition();
        else auditionAudio(item);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <AuditionGlyph status={status} size={size} />
    </span>
  );
}
