// A text's looks to choose from (textState.js PRESETS): a strip to scroll sideways, as the
// frame's templates are, and a grid of all of them once it is opened.

import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { showCell } from "../components/showCell";
import { PRESETS } from "../textState";
import { PresetPreview, Section } from "./controls";

/** `value`: the name of the one the text was given last, or null; onPick(preset). */
export default function PresetStrip({ value = null, onPick }) {
  const { t } = useTranslation("editor");
  const [expanded, setExpanded] = useState(false);
  // The strip opens at the one that is on.
  const at = PRESETS.findIndex(({ name }) => name === value);
  const showCurrent = useCallback((strip) => showCell(strip, at), [at]);
  const chip = (preset) => {
    const isOn = value === preset.name;
    return (
      <button
        key={preset.name}
        type="button"
        data-text-preset={preset.name}
        aria-pressed={isOn}
        className={[
          "flex w-full flex-col items-center gap-1 rounded-md border px-1 py-2 transition-colors",
          isOn
            ? "border-[rgb(var(--accent-color))] bg-[rgb(var(--accent-color)/0.08)]"
            : "border-border/60 bg-app hover:border-border hover:bg-hover",
        ].join(" ")}
        onClick={() => onPick(preset)}
      >
        <PresetPreview preset={preset} />
        <span className={["text-[9px] whitespace-nowrap", isOn ? "text-[rgb(var(--accent-color))]" : "text-muted2"].join(" ")}>{preset.name}</span>
      </button>
    );
  };
  return (
    <div data-testid="text-presets">
      <Section label={t("text.presets")} action={
        <button
          type="button"
          title={expanded ? t("border.collapse") : t("border.expand")}
          onClick={() => setExpanded((v) => !v)}
          className="flex h-5 w-5 items-center justify-center rounded-full text-muted2 hover:bg-hover hover:text-text"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
      }>
        {expanded ? (
          <div className="grid grid-cols-4 gap-1.5">{PRESETS.map(chip)}</div>
        ) : (
          // Compact strip: scroll horizontally; scrollbar hidden (drag/wheel to scroll).
          <div ref={showCurrent} className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {PRESETS.map((preset) => (
              <div key={preset.name} className="w-[23%] shrink-0">{chip(preset)}</div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
