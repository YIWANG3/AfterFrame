import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { formatAperture, formatFocalLength, formatISO, formatShutterSpeed, localFileUrl } from "../utils/format";
import manifest from "../../sample-photos/manifest.json";

const cover = "sample-12.jpg";
const photos = [cover, ...Object.keys(manifest).filter((name) => name !== cover)];
const interval = 6000;
const reducedMotion = "(prefers-reduced-motion: reduce)";
const photoUrl = (directory, index) => localFileUrl(`${directory}/${photos[index]}`);

function Control({ icon: Icon, label, onClick }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick}
      className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/15 focus-visible:outline focus-visible:outline-white">
      <Icon className="h-4 w-4" />
    </button>
  );
}

export default function SampleCarousel({ directory, suspended }) {
  const { t } = useTranslation("app");
  const [playing, setPlaying] = useState(() => !window.matchMedia(reducedMotion).matches);
  const [index, setIndex] = useState(0);
  const [frames, setFrames] = useState([0]);
  const current = frames.at(-1);

  useEffect(() => {
    const motion = window.matchMedia(reducedMotion);
    const onChange = () => { if (motion.matches) setPlaying(false); };
    motion.addEventListener("change", onChange);
    return () => motion.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!playing || suspended) return;
    const timer = setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % photos.length);
    }, interval);
    return () => clearInterval(timer);
  }, [playing, suspended]);

  // Keep only the outgoing and incoming frames. Leave the previous photo
  // and its caption in place until the next full-size JPEG is decoded.
  useEffect(() => {
    if (index === current) return;
    let cancelled = false;
    const image = new Image();
    image.src = photoUrl(directory, index);
    image.decode().then(() => {
      if (!cancelled) setFrames([current, index]);
    }).catch(() => { /* A missing sample can be skipped on the next advance. */ });
    return () => { cancelled = true; };
  }, [directory, current, index]);

  function step(delta) {
    setPlaying(false);
    setIndex((i) => (i + delta + photos.length) % photos.length);
  }

  const name = photos[current];
  const photo = manifest[name];
  const exposure = [
    formatFocalLength(photo.focal_length), formatAperture(photo.aperture),
    formatShutterSpeed(photo.shutter_speed), formatISO(photo.iso),
  ].filter(Boolean).join("   ·   ");

  return (
    <figure aria-label={t("setup.photos.title")} className="setup-photos relative hidden w-[48%] overflow-hidden rounded-xl bg-black md:block">
      {frames.map((frame) => (
        <img key={frame} src={photoUrl(directory, frame)} alt="" draggable={false}
          className="absolute inset-0 h-full w-full object-cover" />
      ))}
      <figcaption className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-t from-black/65 pb-8 pl-12 pr-8 pt-24 text-white">
        <div aria-live={playing ? "off" : "polite"} aria-atomic="true">
          <div className="text-sm font-medium">{photo.camera_model || name}</div>
          <div className="mt-1 whitespace-pre text-xs tabular-nums text-white/80">
            {exposure || `${photo.width} × ${photo.height}`}
          </div>
        </div>
        <div className="flex items-center text-white/90 drop-shadow-md">
          <Control icon={playing ? Pause : Play} label={t(playing ? "setup.photos.pause" : "setup.photos.play")} onClick={() => setPlaying(!playing)} />
          <span className="mx-1 h-3 w-px bg-white/25" />
          <Control icon={ChevronLeft} label={t("setup.photos.previous")} onClick={() => step(-1)} />
          <span className="min-w-10 text-center text-xs tabular-nums">{current + 1} / {photos.length}</span>
          <Control icon={ChevronRight} label={t("setup.photos.next")} onClick={() => step(1)} />
        </div>
      </figcaption>
    </figure>
  );
}
