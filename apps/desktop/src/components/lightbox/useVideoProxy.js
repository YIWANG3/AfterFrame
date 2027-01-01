import { useEffect, useLayoutEffect, useRef, useState } from "react";
import api from "../../api";

// The H.264 copy of a clip Chromium can't play (10-bit HEVC, say): made when the player says so,
// which takes seconds, and played instead, if its clip is still the one shown by then. Back on a
// clip it is asked for anew: the main process knows whether the one it made is still good.
export default function useVideoProxy(item) {
  const id = item?.asset_id;
  const [proxy, setProxy] = useState(null); // whose it is, and its file once that is there
  const shownRef = useRef(id);
  const makingRef = useRef(new Map()); // how many are being made, by clip: going back starts another

  useLayoutEffect(() => { shownRef.current = id; }, [id]);
  // Not one this clip asked for as it came up, before this ran.
  useEffect(() => { setProxy((now) => (now?.id === id ? now : null)); }, [id]);
  const own = proxy?.id === id ? proxy : null;

  const requestProxy = () => {
    const file = item?.image_path;
    if (!file || own) return;
    setProxy({ id, src: null });
    const making = makingRef.current;
    making.set(id, (making.get(id) || 0) + 1);
    Promise.resolve(api.videoProxy(file)).catch(() => null).then((src) => {
      const others = making.get(id) - 1;
      if (others) making.set(id, others);
      else making.delete(id);
      if (shownRef.current !== id) return;
      if (src) setProxy({ id, src });
      else if (!others) setProxy((now) => (now?.id === id && !now.src ? null : now));
    });
  };

  return { proxySrc: own?.src || null, proxyPending: !!own && !own.src, requestProxy };
}
