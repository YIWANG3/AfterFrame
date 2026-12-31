// A picture as the page itself loads it, to draw on a canvas: a preview, or an
// original the decoder on the GPU does not take. In the shape of
// openLargeImage's answer (largeImage.js): {picture, width, height}, upright,
// or null when it can't be read.

export function openPicture(url) {
  const picture = new Image();
  // Without it a media:// picture taints what it is drawn on (loadPicture.js).
  picture.crossOrigin = "anonymous";
  picture.decoding = "async";
  picture.src = url;
  let cancelled = false;
  async function load() {
    // decode() refuses very large pictures that draw all the same.
    try { await picture.decode(); } catch { if (!picture.complete) return null; }
    const { naturalWidth: width, naturalHeight: height } = picture;
    return cancelled || !width || !height ? null : { picture, width, height, orientation: 1, hdr: false };
  }
  return {
    promise: load(),
    cancel() {
      if (cancelled) return;
      cancelled = true;
      picture.removeAttribute("src");
    },
  };
}
