// A name being typed in place (new folder, rename). Enter or blur commits a
// changed, non-empty value; Escape cancels. Switching to another app is not a
// blur here: the field stays open with what was typed. Enter that ends a word
// being composed (Chinese, Japanese input) only ends that. `allowEmpty`: an
// emptied name is one too, confirmed as "" (a layer's, back to its own).
import { useEffect, useRef, useState } from "react";
import { FIELD_CHROME } from "../ui/fields";
import { blurLeftWindow, useRefocusOnWindowReturn } from "../hooks/useWindowSwitch";

export default function InlineEdit({ initial, onConfirm, onCancel, placeholder, allowEmpty = false }) {
  const ref = useRef(null);
  const done = useRef(false);
  const [value, setValue] = useState(initial);
  useRefocusOnWindowReturn(ref);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  function commit() {
    if (done.current) return;
    done.current = true;
    const trimmed = value.trim();
    if ((trimmed || allowEmpty) && trimmed !== initial) {
      void onConfirm(trimmed);
    } else {
      onCancel();
    }
  }
  return (
    <input
      ref={ref}
      className={`h-6 w-full rounded-full px-2.5 text-[13px] ${FIELD_CHROME}`}
      value={value}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={(e) => { if (!blurLeftWindow(e)) commit(); }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent?.isComposing) { e.preventDefault(); commit(); }
        if (e.key === "Escape") { e.preventDefault(); if (!done.current) { done.current = true; onCancel(); } }
      }}
    />
  );
}
