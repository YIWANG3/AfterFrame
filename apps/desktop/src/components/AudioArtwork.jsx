import { memo, useMemo, useRef } from "react";
import { AudioLines } from "lucide-react";
import { localFileUrl } from "../utils/format";
import PreviewImage from "./PreviewImage";
import { artworkPath } from "./audioWaveform";
import { useAudioWaveform } from "./useAudioWaveform";
import "./audioArtwork.css";

// Only an uncovered track requests measurements. The player also uses
// this component, so keep playback time updates out of the artwork.
const SoundArtwork = memo(function SoundArtwork({ item }) {
  const artwork = useRef(null);
  const data = useAudioWaveform(item, { artwork });
  const paths = useMemo(() => data && [10, 40, 80].map((count) => (
    <path key={count} data-bars={count} d={artworkPath(data, count)} />
  )), [data]);
  return (
    <div ref={artwork} className="sound-artwork grid h-full w-full place-items-center text-text" aria-hidden="true">
      {paths ? (
        <svg data-audio-envelope="" viewBox="0 0 160 72" fill="none" stroke="currentColor" strokeLinecap="round">
          {paths}
        </svg>
      ) : (
        <AudioLines data-audio-placeholder="" className="h-1/3 w-1/3 opacity-40" strokeWidth={1.5} />
      )}
    </div>
  );
});

// Only the cached artwork is an image. Never let an absent or broken
// thumbnail trigger an attempt to decode the audio file itself as an image.
export default function AudioArtwork({
  item, className, title, fit = "contain", eager = true, scrollRootRef, revision, onNaturalSize,
}) {
  const path = item.preview_path || item.image_preview_path;
  const fallback = <SoundArtwork item={item} />;
  return (
    <div className={className} title={title} data-audio-artwork="">
      {path ? (
        <PreviewImage
          src={localFileUrl(path, revision || item.modified_time || item.image_metadata?.modified_time)}
          alt=""
          placeholderLabel={fallback}
          fit={fit}
          eager={eager}
          scrollRootRef={scrollRootRef}
          onNaturalSize={onNaturalSize}
          className="pointer-events-none"
        />
      ) : fallback}
    </div>
  );
}
