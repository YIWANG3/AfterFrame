// What a panel has for what is selected as one thing, a group or two and more: where they are
// to one another, and how opaque they are. No more than that: what else a layer has is in the
// inspector of the one selected. Properties, the Text and the Frame panel all have it.

import {
  AlignHorizontalJustifyStart, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, Columns2, Rows2,
} from "lucide-react";
import { SliderRow } from "../../../ui";
import { aligned } from "../textAlign";

const ALIGN = [
  [["left", AlignHorizontalJustifyStart], ["centerH", AlignHorizontalJustifyCenter], ["right", AlignHorizontalJustifyEnd]],
  [["top", AlignVerticalJustifyStart], ["centerV", AlignVerticalJustifyCenter], ["bottom", AlignVerticalJustifyEnd]],
  [["distributeH", Columns2], ["distributeV", Rows2]],
];

/**
 * @param {object} props
 *   align: null, or { items: [{ id, box }], onAlign(moves) }: those that can be aligned, each
 *     with the box around it, and by how much they move to be (textAlign.aligned), one step
 *   opacity: null, or { value, onChange(value), onCommit() }: how opaque they are, in percent,
 *     null where that differs; onChange as it is dragged or typed, onCommit at its end
 */
export default function SelectionSection({ t, align = null, opacity = null }) {
  if (!align && !opacity) return null;
  return (
    <div className="space-y-2 border-b border-border/60 px-4 py-3">
      {align && (
        <div className="flex items-center gap-0.5 rounded bg-app p-1">
          {ALIGN.flatMap((ways, i) => [
            i > 0 && <div key={i} className="mx-0.5 h-3.5 w-px bg-border/60" />,
            ...ways.map(([how, Icon]) => (
              <button
                key={how}
                type="button"
                title={t(`text.align.${how}`)}
                data-align={how}
                // Two have but one gap between them.
                disabled={i === 2 && align.items.length < 3}
                className="flex h-6 w-6 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted2"
                onClick={() => align.onAlign(aligned(align.items, how))}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            )),
          ])}
        </div>
      )}
      {opacity && (
        <SliderRow
          compact
          label={t("text.opacity")}
          min={0}
          max={100}
          suffix="%"
          value={opacity.value}
          mixed={opacity.value === null ? t("text.mixed") : undefined}
          onChange={opacity.onChange}
          onCommit={() => opacity.onCommit()}
          testId="selection-opacity"
          inputTestId="selection-opacity-input"
        />
      )}
    </div>
  );
}
