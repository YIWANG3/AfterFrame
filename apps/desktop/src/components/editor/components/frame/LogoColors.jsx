// The colour of a logo: by itself (black or white by what is behind it, or the mark's own
// colours), white, black, or any. In the frame's panel under the camera's logos, and in the
// logo's own.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { COLOR_SWATCHES } from "../../textState";
import Swatch from "./Swatch";

const PLAIN = [["white", "#ffffff"], ["black", "#141414"]];
// A colour on its way is a new picture of the logo each time: no more of them than this apart.
const LIVE_MS = 80;

/**
 * @param {object} props
 *   value: { chosen, color, keepsOwn } (state/useLogoColor.js)
 *   onPick(color | null): null, by itself
 */
export default function LogoColors({ value: { chosen, color, keepsOwn }, onPick }) {
  const { t } = useTranslation("editor");
  const customRef = useRef(null);
  const [isPicking, setIsPicking] = useState(false);
  const live = useSpaced(onPick, LIVE_MS);
  const now = chosen?.toLowerCase() ?? null;
  const isCustom = !!now && !PLAIN.some(([, plain]) => plain === now);
  const ring = "border-[rgb(var(--accent-color))] ring-1 ring-[rgb(var(--accent-color))]";
  return (
    <div className="flex min-w-0 items-center gap-1.5" role="group" aria-label={t("text.color")} data-logo-colors="true">
      <button
        type="button"
        data-logo-color="auto"
        aria-pressed={!now}
        onClick={() => { if (now) onPick(null); }}
        className={`h-[18px] flex-none rounded-full border px-2 text-[10px] leading-none transition ${now ? "border-border/70 text-muted hover:border-muted hover:text-text" : `${ring} text-text`}`}
      >
        {t(keepsOwn ? "frame.logoDefault" : "split.auto")}
      </button>
      {PLAIN.map(([name, plain]) => (
        <Swatch key={plain} color={plain} isOn={now === plain} label={t(`border.bg.${name}`)} data-logo-color={name} onClick={() => onPick(plain)} />
      ))}
      <button
        ref={customRef}
        type="button"
        data-logo-color="custom"
        title={t("text.editColor")}
        aria-label={t("text.editColor")}
        aria-pressed={isCustom}
        onClick={() => setIsPicking((was) => !was)}
        className={`swatch-custom h-[18px] w-[18px] flex-none cursor-pointer rounded-full border ${isCustom ? ring : "border-border/70"}`}
        style={{ background: chosen ?? color, "--swatch-r": "999px" }}
      />
      {isPicking && (
        <ColorPickerPopover
          anchorEl={customRef.current}
          onClose={() => { live.flush(); setIsPicking(false); }}
          color={chosen ?? color}
          onChange={live.call}
          presets={COLOR_SWATCHES}
          showOpacity={false}
        />
      )}
    </div>
  );
}

// `call`, at most once in `ms`, the last of what came in between after it.
function useSpaced(callback, ms) {
  const callbackRef = useRef(callback);
  useEffect(() => { callbackRef.current = callback; });
  const [spaced] = useState(() => {
    let timer = null;
    let waiting = null; // { value }
    const send = () => {
      timer = null;
      if (!waiting) return;
      const { value } = waiting;
      waiting = null;
      callbackRef.current(value);
      timer = setTimeout(send, ms);
    };
    return {
      call(value) {
        waiting = { value };
        if (!timer) send();
      },
      flush() {
        clearTimeout(timer);
        send();
      },
      stop: () => clearTimeout(timer),
    };
  });
  useEffect(() => spaced.stop, [spaced]);
  return spaced;
}
