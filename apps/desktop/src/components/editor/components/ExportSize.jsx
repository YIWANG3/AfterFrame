// The size the output is saved at, in the card under the top bar's size (ExportMenu): the
// photo's own, a long edge, or one typed in. It is a setting of the edit, a step of it like any
// other. Under it, on the desktop, which export preset the files go by.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { useExportPresets } from "../../../exports/presets";
import { Chip, NumberInput } from "../../../ui";
import ExportPresetPicker from "../../ExportPresetPicker";
import { Section } from "../text/controls";
import HeaderPopover from "./HeaderPopover";

// The long edges offered besides the photo's own and one typed in.
const EXPORT_EDGES = [4096, 2048];
// The least long edge one typed in can be.
const LEAST_EDGE = 256;

/** Which of the chips a scale (board.export.scale) is: "native", a long edge of EXPORT_EDGES
 *  ("2048"), or "custom" for any other: one typed in, or an agent's width or factor. */
export function exportChoiceOf(scale) {
  if (!scale || scale.mode === "native") return "native";
  return scale.mode === "long-edge" && EXPORT_EDGES.includes(scale.px) ? String(scale.px) : "custom";
}

/**
 * @param {object} props
 *   scale: as it is asked (board.export.scale); size: what it is saved at ("3000 × 2000"); edge:
 *     that size's long edge; limit: the long edge it is never larger than (exportLimitOf); null
 *     where not known
 *   onScale(scale)
 */
export default function ExportSize({ scale = null, size = null, edge = null, limit = null, onScale }) {
  const { t } = useTranslation("editor");
  // The scale (as JSON) the Custom chip was opened on, its box shown before anything is typed
  // in it; none once a size is chosen, and closed by itself once the scale is another.
  const [typingOn, setTypingOn] = useState(null);
  const scaleKey = JSON.stringify(scale ?? null);
  const isTyping = typingOn === scaleKey;
  const chosen = isTyping ? "custom" : exportChoiceOf(scale);
  const choose = (next) => {
    setTypingOn(null);
    onScale(next);
  };
  const chip = (key, label, onClick, more = {}) => (
    <Chip key={key} variant="option" on={chosen === key} aria-pressed={chosen === key} data-export-size={key} onClick={onClick} {...more}>
      {label}
    </Chip>
  );
  return (
    <div className="flex flex-col gap-1.5" data-export="true">
      <div className="grid grid-cols-2 gap-1 [&>button]:justify-center [&>button]:px-1.5">
        {chip("native", t("artboard.exportNative"), () => choose({ mode: "native" }))}
        {EXPORT_EDGES.map((px) => {
          // Past the photo's own size it would be that size: not offered, but the one chosen
          // stays as it is, the size it comes to beside it.
          const isLarger = limit != null && px > limit && exportChoiceOf(scale) !== String(px);
          return chip(String(px), t("artboard.exportLongEdge", { px }), () => choose({ mode: "long-edge", px }), {
            disabled: isLarger, title: isLarger ? t("artboard.exportLarger") : undefined,
          });
        })}
        {chip("custom", t("artboard.exportCustom"), () => setTypingOn(chosen === "custom" ? typingOn : scaleKey))}
      </div>
      {(chosen === "custom" || size) && (
        <div className="flex h-6 items-center justify-between text-[10.5px] text-muted2">
          {size ? <span className="tabular-nums" data-export-pixels="true">{size}</span> : <span />}
          {chosen === "custom" && (
            <NumberInput
              testId="export-px"
              ariaLabel={t("artboard.exportCustom")}
              className="w-16"
              suffix="px"
              // Opened by its chip, it is typed in at once; shown for a size there is, it waits.
              autoFocus={isTyping}
              min={Math.min(LEAST_EDGE, limit ?? LEAST_EDGE)}
              max={limit ?? undefined}
              value={edge ?? scale?.px ?? null}
              onCommit={(value) => {
                const px = Math.round(value);
                if (px >= 1) choose({ mode: "long-edge", px });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

// What the button says: the size it is saved at as it was asked.
function choiceLabel(scale, edge, t) {
  const choice = exportChoiceOf(scale);
  if (choice === "native") return t("artboard.exportNative");
  return t("artboard.exportLongEdge", { px: choice === "custom" ? edge ?? scale?.px ?? "" : choice });
}

/**
 * The size in the top bar, and what it opens.
 * @param {object} props
 *   size: ExportSize's props; null where what is saved has a size of its own (Split)
 *   hasPresets: whether files are written here at all (not on the web)
 */
export function ExportMenu({ size, hasPresets, disabled }) {
  const { t } = useTranslation("editor");
  const { preset } = useExportPresets();
  const presetName = hasPresets && preset ? preset.name.trim() || t("exports.untitled", { ns: "settings" }) : null;
  if (!size && !hasPresets) return null;
  const words = [size && choiceLabel(size.scale, size.edge, t), presetName].filter(Boolean);
  return (
    <HeaderPopover
      testId="export-menu"
      title={t("artboard.export")}
      width={248}
      disabled={disabled}
      className="inline-flex h-7 shrink-0 items-center gap-1 text-[11.5px]"
      label={(
        <>
          <span className="max-w-[150px] truncate">{words.join(" · ") || t("exports.defaults", { ns: "settings" })}</span>
          <ChevronDown className="h-3 w-3 flex-none opacity-60" />
        </>
      )}
    >
      {(close) => (
        <>
          {size && <Section label={t("artboard.export")}><ExportSize {...size} /></Section>}
          {hasPresets && <Section label={t("exports.preset", { ns: "settings" })}><ExportPresetPicker wide onManage={close} /></Section>}
        </>
      )}
    </HeaderPopover>
  );
}
