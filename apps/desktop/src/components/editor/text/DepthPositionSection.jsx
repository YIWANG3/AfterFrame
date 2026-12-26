// Where a text or a sticker on the photo is in the photo's depth (docs/edit-document.md 8.7):
// its own inspector's, shown where the photo has its depth.

import { useTranslation } from "react-i18next";
import { SliderRow } from "../../../ui";
import { Section } from "./controls";

/** Where a layer is in the photo's depth: 100% in front of everything, less behind what is
 *  nearer. `onDepthPosition(id, z)` writes it, a drag one step its release ends
 *  (`onDepthCommit`). */
export default function DepthPositionSection({ layer, onDepthPosition, onDepthCommit }) {
  const { t } = useTranslation("editor");
  return (
    <Section label={t("text.depthPosition")}>
      <SliderRow
        min={0}
        max={100}
        value={Math.round((layer.occlusion?.z ?? 1) * 100)}
        onChange={(v) => onDepthPosition?.(layer.id, v / 100)}
        onCommit={onDepthCommit}
        suffix="%"
        compact
        testId="depth-position"
        ariaLabel={t("text.depthPosition")}
      />
    </Section>
  );
}
