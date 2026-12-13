import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, Volume1, VolumeX, X } from "lucide-react";
import { fileName, formatDuration, httpMediaUrl } from "../utils/format";
import { Z } from "../ui";
import AudioArtwork from "./AudioArtwork";
import WaveformBars from "./WaveformBars";
import { useAudioWaveform } from "./useAudioWaveform";
import { clearAudition, paintAuditionProgress, provideAudition, publishAudition } from "./audioAudition";
import "./audioPlayer.css";

function trackKey(item) {
  return JSON.stringify([item.asset_id, item.image_path, item.modified_time, item.exists_on_disk]);
}

// One audition per open catalog. A selection change doesn't own the sound.
// Only the player re-renders on timeupdate, even with a large gallery open.
// Over the lightbox, which is black in either theme, it takes dark tokens
// as the lightbox's own info pane does.
export default function AudioPlayer({ ref, dark = false }) {
  const [track, setTrack] = useState(null);
  const [volume, setVolume] = useState(0.65);
  const controls = useRef(null);
  const held = useRef(null);
  held.current = track;
  const audition = useCallback((item) => {
    if (held.current && trackKey(held.current) === trackKey(item) && controls.current) {
      controls.current.toggle();
    } else {
      setTrack(item);
    }
  }, []);
  useImperativeHandle(ref, () => ({ audition }), [audition]);
  // Cards and the Inspector's cover ask through the shared audition state.
  useEffect(() => provideAudition(audition), [audition]);
  return track ? (
    <Track key={trackKey(track)} item={track} ref={controls} dark={dark} volume={volume} onVolume={setVolume} onClose={() => setTrack(null)} />
  ) : null;
}

function Track({ item, ref, dark, volume, onVolume, onClose }) {
  const audio = useRef(null);
  const seek = useRef(null);
  const { t } = useTranslation("nav");
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const meta = item.image_metadata || {};
  const name = meta.title || fileName(item.image_path);
  const original = item.exists_on_disk !== false ? item.image_path : null;
  const error = !original || failed;
  const src = httpMediaUrl(original);
  const data = useAudioWaveform(item, { duration: error ? 0 : duration });

  // timeupdate is enough for the clock and slider value, but too coarse
  // for motion. Only the seek bar needs a repaint on each playing frame.
  const pausedAt = playing ? null : elapsed;
  useLayoutEffect(() => {
    const bar = seek.current;
    const media = audio.current;
    if (!bar || !duration) return;
    let frame;
    function paint() {
      const time = pausedAt ?? media.currentTime;
      const fraction = Math.min(1, time / duration);
      bar.style.setProperty("--audio-progress", fraction);
      paintAuditionProgress(fraction);
      if (pausedAt === null) frame = requestAnimationFrame(paint);
    }
    paint();
    return () => cancelAnimationFrame(frame);
  }, [duration, pausedAt, error]);

  useEffect(() => { audio.current.volume = volume; }, [volume]);

  // Tell the covers which track this is and whether it sounds.
  const id = item.asset_id;
  useEffect(() => { publishAudition(id, playing && !error); }, [id, playing, error]);
  useEffect(() => () => clearAudition(id), [id]);

  useEffect(() => {
    const element = audio.current;
    if (!src) return undefined;
    element.src = src;
    void element.play().catch((err) => {
      if (err.name !== "AbortError") setFailed(true);
    });
    return () => {
      element.pause();
      element.removeAttribute("src");
      element.load();
    };
  }, [src]);

  useImperativeHandle(ref, () => ({ toggle }));

  function toggle() {
    const element = audio.current;
    if (element.paused) {
      setFailed(false);
      if (element.error) element.load();
      void element.play().catch((err) => { if (err.name !== "AbortError") setFailed(true); });
    } else element.pause();
  }

  return (
    <section data-audio-player aria-label={t("audio.player")} className={`flex items-center gap-4 pl-2.5 pr-3 text-text ${dark ? "theme-dark" : ""}`} style={{ zIndex: Z.audio }}>
      <audio
        ref={audio}
        onPlaying={() => setPlaying(true)}
        onPause={(event) => { setPlaying(false); setElapsed(event.currentTarget.currentTime); }}
        onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
        onDurationChange={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setDuration(seconds);
        }}
        onError={() => { setFailed(true); setPlaying(false); }}
      />
      {/* A fixed width, so the transport doesn't move from one track to the next. */}
      <div className="flex w-[232px] min-w-0 shrink-0 items-center gap-3" title={fileName(item.image_path)}>
        <AudioArtwork item={item} className="h-10 w-10 shrink-0 overflow-hidden rounded-md" fit="cover" compact />
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium leading-[1.35]">{name}</div>
          <div className="truncate text-[11px] leading-[1.35] text-muted">{meta.artist || (meta.title ? fileName(item.image_path) : "")}</div>
        </div>
      </div>
      <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-text text-app transition-transform hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100" onClick={toggle}
        disabled={error} aria-label={t(playing ? "audio.pause" : "audio.play")}>
        {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="translate-x-px" />}
      </button>
      {error ? (
        <div role="alert" className="min-w-0 flex-1 truncate text-[12px] text-muted">{t(original ? "audio.failed" : "audio.missing")}</div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-muted">{formatDuration(elapsed)}</span>
          <div ref={seek} className="audio-seek relative flex h-8 min-w-0 flex-1 items-center">
            {data ? (
              <>
                <WaveformBars data={data} artwork={false} />
                <span aria-hidden="true" className="audio-playhead" />
              </>
            ) : (
              <div className="h-1 w-full rounded-full bg-text/15"><div className="audio-progress-fill h-full rounded-full bg-accent" /></div>
            )}
            <input type="range" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label={t("audio.seek")}
              min="0" max={duration} step="0.01" value={elapsed} disabled={!duration}
              aria-valuetext={formatDuration(elapsed)}
              onChange={(event) => { audio.current.currentTime = event.target.valueAsNumber; setElapsed(event.target.valueAsNumber); }} />
          </div>
          <span className="w-9 shrink-0 text-[11px] tabular-nums text-muted">{formatDuration(duration || meta.duration)}</span>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <label className="flex items-center gap-1.5 text-muted">
          {volume ? <Volume1 size={16} /> : <VolumeX size={16} />}
          <input type="range" min="0" max="1" step="0.01" className="w-20 cursor-pointer accent-accent"
            aria-label={t("audio.volume")} value={volume} onChange={(event) => onVolume(event.target.valueAsNumber)} />
        </label>
        <button type="button" className="ml-1 grid h-7 w-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-text" aria-label={t("audio.close")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
    </section>
  );
}
