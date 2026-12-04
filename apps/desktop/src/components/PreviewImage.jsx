import { useEffect, useState } from "react";

export default function PreviewImage({
  src,
  alt,
  scrollRootRef,
  // Load at once, however far from the screen, and show without the fade.
  eager = false,
  className,
  fit = "cover",
  placeholderLabel = "No preview",
  onLoadError,
  onLoadSuccess,
  onNaturalSize,
}) {
  const [container, setContainer] = useState(null);
  const [nearScreen, setNearScreen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setNearScreen(false);
    setErrored(false); // new src (e.g. a cache-busted retry) → give it a fresh chance
  }, [src]);

  // The only gate on loading: no loading="lazy" on the <img>. The browser's own
  // look-ahead is cut off at body's overflow: clip and #root's clip-path, so a
  // lazy image waits until it is on screen and the 600px here does nothing.
  useEffect(() => {
    if (!src || !container || eager) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearScreen(true);
          observer.disconnect();
        }
      },
      {
        root: scrollRootRef?.current || null,
        rootMargin: "600px 0px 600px 0px",
        threshold: 0.01,
      },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [src, container, scrollRootRef, eager]);

  // What has loaded stays, whichever way it came.
  const shouldLoad = eager || nearScreen || loaded;

  // Pulse only while a load is pending. An infinite animation left under a
  // loaded (or failed) image makes Chromium composite every frame forever:
  // ~35% CPU in the GPU process with the gallery just sitting there.
  const loading = Boolean(src) && !loaded && !errored;

  return (
    <div ref={setContainer} className="relative h-full w-full overflow-hidden">
      <div className={`absolute inset-0 bg-[rgba(255,255,255,0.04)] dark:bg-[rgba(255,255,255,0.03)] ${loading ? "animate-pulse" : ""}`} />
      {!src ? (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-muted">{placeholderLabel}</div>
      ) : null}
      {src && shouldLoad && !errored ? (
        <img
          // A cached/instant source (blob:, warm cache) can finish before
          // React attaches onLoad — the ref catches that missed event.
          ref={(el) => { if (el && el.complete && el.naturalWidth > 0) { setLoaded(true); onNaturalSize?.(el.naturalWidth, el.naturalHeight); } }}
          src={src}
          alt={alt}
          decoding="async"
          className={[
            "absolute inset-0 h-full w-full",
            eager ? "" : "transition-[opacity,transform] duration-300 ease-out group-hover:scale-[1.03]",
            eager || loaded ? "opacity-100" : "opacity-0",
            fit === "contain" ? "object-contain" : "object-cover",
            className || "",
          ].join(" ")}
          onLoad={(e) => { setLoaded(true); onLoadSuccess?.(); onNaturalSize?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight); }}
          onError={() => { setErrored(true); onLoadError?.(); }}
        />
      ) : null}
      {errored ? (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-muted">{placeholderLabel}</div>
      ) : null}
    </div>
  );
}
