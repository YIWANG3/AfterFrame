import { Music } from "lucide-react";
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
      <Music aria-hidden="true" className="h-2/5 w-2/5 opacity-[0.34] [&_circle]:fill-current" />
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
