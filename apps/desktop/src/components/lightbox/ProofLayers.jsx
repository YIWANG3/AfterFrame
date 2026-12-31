import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import LargeImageLayer from "./LargeImageLayer";
import ProofCanvas from "./ProofCanvas";

// The photo on paper, in place of the lightbox's <img>s, which no filter can
// put on one: the preview, and the original over it once it is there. (The
// original the decoder draws on the GPU is a layer of the lightbox's own, given
// the same look.) Where there is no GPU to draw with, a canvas without it.
//
// onShown      (url) → the picture that is on paper now, and can go from under
//              here; null when none is any more
export default function ProofLayers({ ref, url, detailUrl, look, viewportRef, getView, getSize, onShown }) {
  const baseRef = useRef(null);
  const detailRef = useRef(null);
  const [failedUrl, setFailedUrl] = useState(null);
  const [failedDetailUrl, setFailedDetailUrl] = useState(null);
  useImperativeHandle(ref, () => ({
    paint() {
      baseRef.current?.paint();
      detailRef.current?.paint();
    },
  }));
  const gone = useEffectEvent(() => onShown(null));
  useEffect(() => () => gone(), []);
  const shown = () => onShown(url);
  const shared = { look, viewportRef, getView, getSize };
  if (failedUrl === url) return <ProofCanvas ref={baseRef} url={url} detailUrl={detailUrl} look={look} getView={getView} getSize={getSize} onReady={shown} />;
  return (
    <>
      <LargeImageLayer ref={baseRef} name="proof" layerKey={url} url={url} onFail={setFailedUrl} onReady={shown} {...shared} />
      {/* Larger than the GPU takes, or unreadable: the preview stays. */}
      {detailUrl && detailUrl !== failedDetailUrl ? (
        <LargeImageLayer ref={detailRef} name="proof-detail" layerKey={detailUrl} url={detailUrl} onFail={setFailedDetailUrl} {...shared} />
      ) : null}
    </>
  );
}
