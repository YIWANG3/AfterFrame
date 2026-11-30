import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, VolumeX, Maximize2 } from "lucide-react";
import { keyPressesControl, useOwnsKeys } from "../ui/layers";
import useNativeVideo from "../hooks/useNativeVideo";
import api from "../api";

// mm:ss (or h:mm:ss) for the scrubber readout.
function fmtTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

// Custom video player — replaces Chromium's default controls with an
// app-styled bar (play/pause, scrubber, time, volume, fullscreen). Click the
// frame to toggle play. Used in the Lightbox for video assets.
export default function VideoPlayer({ src, nativePath, onError }) {
  const videoRef = useRef(null);
  const surfaceRef = useRef(null);
  const containerRef = useRef(null);
  const native = useNativeVideo(nativePath, surfaceRef);
  const { enabled: nativeEnabled, togglePlay: nativeTogglePlay, seek: nativeSeek, toggleMute: nativeToggleMute } = native;
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  // The clip loaded with no picture (see onLoadedMetadata): it stays paused
  // and silent while the caller makes a proxy to play instead.
  const [noPicture, setNoPicture] = useState(false);

  const togglePlay = useCallback(() => {
    if (nativeEnabled) { nativeTogglePlay(); return; }
    const v = videoRef.current;
    if (!v || noPicture) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, [nativeEnabled, nativeTogglePlay, noPicture]);

  const seek = useCallback((value) => {
    if (nativeEnabled) { nativeSeek(value); return; }
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = value;
    setTime(value);
  }, [nativeEnabled, nativeSeek]);

  const toggleMute = useCallback(() => {
    if (nativeEnabled) { nativeToggleMute(); return; }
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  }, [nativeEnabled, nativeToggleMute]);

  // macOS, either engine: the window fills the screen (the shell's simple
  // fullscreen) and the lightbox puts it back when it closes. DOM fullscreen
  // can leave the transparent window stuck, and can't hold the native picture.
  const toggleFullscreen = useCallback(() => {
    if (api.platform === "darwin" && api.has("toggleVideoFullscreen")) {
      Promise.resolve(api.toggleVideoFullscreen()).catch(() => {});
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  }, []);

  // Spacebar toggles play while a video is open: not while something is open
  // over the player (Settings, a dialog, a menu: ui/layers.js), and not on a
  // button the keyboard focused, which Space presses.
  const ownsKeys = useOwnsKeys();
  useEffect(() => {
    function onKey(e) {
      if (!ownsKeys() || keyPressesControl(e)) return;
      if (e.code === "Space") { e.preventDefault(); e.stopPropagation(); togglePlay(); }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [togglePlay, ownsKeys]);

  const playback = native.enabled ? native : { playing, time, duration, muted };
  const progress = playback.duration > 0 ? (playback.time / playback.duration) * 100 : 0;

  return (
    <div ref={containerRef} className="absolute inset-0 flex flex-col bg-black" onClick={(e) => e.stopPropagation()}>
      {/* Native layers sit above Chromium: reserve the lightbox arrow gutters
          so its DOM navigation remains visible and clickable. */}
      <div ref={surfaceRef} data-video-engine={native.enabled ? "avplayer" : "html"} data-video-session={native.enabled ? native.session : undefined} data-video-ready={native.enabled ? String(native.ready) : undefined} className={`relative min-h-0 flex-1 cursor-pointer ${native.enabled ? "mx-16" : ""}`} onClick={togglePlay}>
        {!native.enabled && <video
          ref={videoRef}
          key={src}
          src={src}
          autoPlay
          playsInline
          className="absolute inset-0 m-auto max-h-full max-w-full"
          onError={onError}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration);
            setMuted(e.currentTarget.muted);
            // Chromium on Windows has no HEVC decoder of its own: such a clip
            // "plays", sound and time running, with no picture and no error.
            // That is an error too, for which the caller has a proxy. Until
            // the proxy is ready, the clip is held still and silent: autoplay
            // would otherwise run its sound and the scrubber with nothing to
            // see, for as long as the proxy takes.
            if (!e.currentTarget.videoWidth) {
              e.currentTarget.muted = true;
              e.currentTarget.pause();
              setNoPicture(true);
              onError?.(e);
            }
          }}
        />}
      </div>

      <div
        className="flex shrink-0 items-center gap-3 px-5 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={togglePlay} className="flex h-8 w-8 items-center justify-center rounded-md text-white/85 transition-colors hover:bg-white/10 hover:text-white">
          {playback.playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
        </button>

        <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-white/70">{fmtTime(playback.time)}</span>

        {/* Div-based bar (solid accent fill, round thumb, no border); the native
            range sits transparent on top for drag + keyboard seeking. */}
        <div className="relative flex h-4 flex-1 items-center">
          <div className="relative h-1 w-full rounded-full bg-white/25">
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${progress}%` }} />
            <div className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-white" style={{ left: `calc(${progress}% - 6px)` }} />
          </div>
          <input
            type="range"
            min={0}
            max={playback.duration || 0}
            step={0.05}
            value={Math.min(playback.time, playback.duration || 0)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        <span className="w-12 shrink-0 text-[11px] tabular-nums text-white/70">{fmtTime(playback.duration)}</span>

        <button type="button" onClick={toggleMute} className="flex h-8 w-8 items-center justify-center rounded-md text-white/85 transition-colors hover:bg-white/10 hover:text-white">
          {playback.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <button type="button" onClick={toggleFullscreen} className="flex h-8 w-8 items-center justify-center rounded-md text-white/85 transition-colors hover:bg-white/10 hover:text-white">
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
