import { localFileUrl } from "../utils/format";
import PreviewImage from "./PreviewImage";

// Only the cached artwork is an image. Never let an absent or broken
// thumbnail trigger an attempt to decode the audio file itself.
export default function AudioArtwork({
  item, className, title, fit = "contain", eager = true, scrollRootRef, revision, onNaturalSize,
}) {
  const path = item.preview_path || item.image_preview_path;
  const fallback = (
    <div className="grid h-full w-full place-items-center bg-selected text-text">
      {/* Phosphor Music Notes (Fill), see licenses/phosphor-icons.txt. */}
      <svg aria-hidden="true" className="h-2/5 w-2/5 opacity-[0.34]" viewBox="0 0 256 256" fill="currentColor">
        <path d="M212.92,17.71a7.89,7.89,0,0,0-6.86-1.46l-128,32A8,8,0,0,0,72,56V166.1A36,36,0,1,0,88,196V102.25l112-28V134.1A36,36,0,1,0,216,164V24A8,8,0,0,0,212.92,17.71Z" />
      </svg>
    </div>
  );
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
