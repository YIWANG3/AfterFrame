import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, Volume1, VolumeX, X } from "lucide-react";
import { fileName, formatDuration, httpMediaUrl } from "../utils/format";
import { Z } from "../ui";
import AudioArtwork from "./AudioArtwork";
import WaveformBars from "./WaveformBars";
import { useAudioWaveform } from "./useAudioWaveform";
import "./audioPlayer.css";

function trackKey(item) {
  return JSON.stringify([item.asset_id, item.image_path, item.modified_time, item.exists_on_disk]);
}

// One audition per open catalog. A selection change doesn't own the sound.
// Only the player re-renders on timeupdate, even with a large gallery open.
export default function AudioPlayer({ ref }) {
  const [track, setTrack] = useState(null);
  const [volume, setVolume] = useState(0.65);
  const controls = useRef(null);
  useImperativeHandle(ref, () => ({
    audition(item) {
      if (track && trackKey(track) === trackKey(item) && controls.current) {
        controls.current.toggle();
      } else {
        setTrack(item);
      }
    },
  }), [track]);
  return track ? (
    <Track key={trackKey(track)} item={track} ref={controls} volume={volume} onVolume={setVolume} onClose={() => setTrack(null)} />
  ) : null;
}

function Track({ item, ref, volume, onVolume, onClose }) {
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
      bar.style.setProperty("--audio-progress", Math.min(1, time / duration));
      if (pausedAt === null) frame = requestAnimationFrame(paint);
    }
    paint();
    return () => cancelAnimationFrame(frame);
  }, [duration, pausedAt, error]);

  useEffect(() => { audio.current.volume = volume; }, [volume]);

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
    <section data-audio-player aria-label={t("audio.player")} className="fixed inset-x-0 bottom-0 flex items-center gap-3 border-t border-border bg-chrome px-4 text-text" style={{ zIndex: Z.audio }}>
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
      <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-text text-app disabled:opacity-40" onClick={toggle}
        disabled={error} aria-label={t(playing ? "audio.pause" : "audio.play")}>
        {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
      </button>
      <AudioArtwork item={item} className="h-9 w-9 shrink-0 overflow-hidden rounded-md" fit="cover" />
      <div className="min-w-0 basis-1/5" title={fileName(item.image_path)}>
        <div className="truncate text-[12px] font-medium">{name}</div>
        <div className="truncate text-[11px] text-muted">{meta.artist || (meta.title ? fileName(item.image_path) : "")}</div>
      </div>
      {error ? (
        <div role="alert" className="flex-1 text-[12px] text-muted">{t(original ? "audio.failed" : "audio.missing")}</div>
      ) : (
        <>
          <span className="text-[11px] tabular-nums text-muted">{formatDuration(elapsed)}</span>
          <div ref={seek} className="audio-seek relative flex h-8 min-w-0 flex-1 items-center">
            {data ? (
              <>
                <WaveformBars data={data} artwork={false} />
                <span aria-hidden="true" className="audio-playhead" />
              </>
            ) : (
              <div className="h-1 w-full rounded-full bg-muted2/30"><div className="audio-progress-fill h-full rounded-full bg-accent" /></div>
            )}
            <input type="range" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label={t("audio.seek")}
              min="0" max={duration} step="0.01" value={elapsed} disabled={!duration}
              aria-valuetext={formatDuration(elapsed)}
              onChange={(event) => { audio.current.currentTime = event.target.valueAsNumber; setElapsed(event.target.valueAsNumber); }} />
          </div>
          <span className="text-[11px] tabular-nums text-muted">{formatDuration(duration || meta.duration)}</span>
        </>
      )}
      <label className="flex items-center gap-1 text-muted">
        {volume ? <Volume1 size={16} /> : <VolumeX size={16} />}
        <input type="range" min="0" max="1" step="0.01" className="w-20 cursor-pointer accent-accent"
          aria-label={t("audio.volume")} value={volume} onChange={(event) => onVolume(event.target.valueAsNumber)} />
      </label>
      <button type="button" className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-text" aria-label={t("audio.close")} onClick={onClose}>
        <X size={15} />
      </button>
    </section>
  );
}
