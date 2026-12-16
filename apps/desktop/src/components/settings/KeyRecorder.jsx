import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../../api";
import { eventBinding } from "../../../shared/shortcuts.mjs";
import { shortcutPlatform } from "../../shortcuts/store";
import { KeyGlyphs } from "./KeyCaps";

// Listens for the next key combination while focused. Modifiers held alone
// show as they are pressed; Escape alone cancels; anything else is the answer.
export default function KeyRecorder({ onRecord, onCancel }) {
  const { t } = useTranslation("settings");
  const ref = useRef(null);
  const [held, setHeld] = useState("");
  useEffect(() => {
    ref.current?.focus();
    // Let the recorder see menu accelerators such as ⌘N.
    void api.setMenuAccelerators?.(false);
    return () => { void api.setMenuAccelerators?.(true); };
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      data-shortcut-recorder="true"
      data-keep-focus
      className="inline-flex h-6 min-w-[96px] items-center justify-center rounded border border-accent bg-accent/10 px-2 text-[11px] text-accent outline-none"
      onBlur={onCancel}
      onKeyDown={(event) => {
        // Every key is the recorder's: Settings must not close on Escape or
        // its own key (⌘, is App's: stop it here), and Space/Enter must not
        // click this button.
        event.preventDefault();
        event.stopPropagation();
        const native = event.nativeEvent;
        if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          onCancel();
          return;
        }
        const binding = eventBinding(native, shortcutPlatform(), { partial: true });
        if (!binding) return;
        if (binding.endsWith("+")) {
          setHeld(binding);
          return;
        }
        onRecord(binding);
      }}
      onKeyUp={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const binding = eventBinding(event.nativeEvent, shortcutPlatform(), { partial: true });
        setHeld(binding?.endsWith("+") ? binding : "");
      }}
    >
      {held ? <KeyGlyphs binding={held} /> : t("shortcuts.pressKeys")}
    </button>
  );
}
