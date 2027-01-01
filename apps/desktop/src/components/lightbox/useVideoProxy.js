import { useEffect, useState } from "react";
import api from "../../api";

// The H.264 copy of a clip Chromium can't play (10-bit HEVC, say): made when the player says so,
// which takes seconds, and played instead. Each clip has its own, whichever is shown when it is
// done. `proxies` has them by asset: the file one is made from, and the copy once it is there.
export default function useVideoProxy(item) {
  const [proxies, setProxies] = useState({});
  const id = item?.asset_id;
  const proxy = proxies[id];

  // One being made is waited for, also by whoever comes back to its clip. One that is there is
  // asked for anew the next time: the cache it is in lets old ones go.
  useEffect(() => {
    setProxies((all) => {
      const kept = Object.entries(all).filter(([of, { src }]) => !src || of === id);
      return kept.length === Object.keys(all).length ? all : Object.fromEntries(kept);
    });
  }, [id]);

  const requestProxy = () => {
    const from = item?.image_path;
    if (!from || proxy?.src || proxy?.from === from) return;
    setProxies((all) => ({ ...all, [id]: { from, src: null } }));
    Promise.resolve(api.videoProxy(from)).catch(() => null).then((src) => setProxies((all) => {
      if (src) return { ...all, [id]: { from, src } };
      // Not one of the same clip that was asked for since, from where its file is now.
      if (all[id]?.from !== from || all[id].src) return all;
      const { [id]: _failed, ...others } = all;
      return others;
    }));
  };

  return { proxySrc: proxy?.src || null, proxyPending: !!proxy && !proxy.src, requestProxy };
}
