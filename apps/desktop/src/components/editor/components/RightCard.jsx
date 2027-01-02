// The right of the editor: the rail, and the card with the panel that is open, with the row of
// its name over it and the way out at its foot where the panel has none of its own.

import { editorToolFeatures } from "../../../../features/index.js";
import api from "../../../api";
import { LAYERS_PANEL_EDGE, RIGHT_CARDS_WIDTH } from "../imageMath";
import { railKeyOf } from "../state/useRightCard";
import PanelChrome from "./PanelChrome";
import PanelFooter from "./PanelFooter";
import PanelHeader from "./PanelHeader";
import PhotoRail from "./PhotoRail";

// The names of the pages, Crop and Split, in the row over each.
const TITLES = {
  crop: "overlay.tools.crop", lut: "image.lut", cutout: "image.cutOut", repaint: "repaint:tool", stickers: "insert.sticker", split: "overlay.tools.split",
};

// The pages of the photo this version lacks, by key, as their manifests say they are then
// (PhotoRail's `lacking`).
const lackingPages = () => Object.fromEntries(editorToolFeatures.filter(({ cap }) => !api.can(cap)).map(({ key, unavailable }) => [key, unavailable]));

/**
 * @param {object} props
 *   panel: panelShown's (useRightCard), what is open, or null; page: useRightCard's
 *   cardRef: the card's element
 *   isReady: the edit the photo has is open: until then nothing in the panel can be pressed
 *   canOpen, lockedHint, unfit, isRepainting, onOpen(key): PhotoRail's
 *   onClose(button): the panel that is open closed
 *   actions: what the row of its name has beside that, or null
 *   repaint: the AI Repaint page, once it was opened: kept, hidden, with its prompt and the
 *     repaint it waits for; else null
 *   children: the panel that is open, but for that, or nothing
 *   t: the editor's
 */
export default function RightCard({ panel, page, cardRef, isReady, canOpen, lockedHint, unfit, isRepainting, onOpen, onClose, actions, repaint, children, t }) {
  // The row over a page, and over Crop and Split. Outside what the page loads by itself.
  const header = TITLES[panel] && (
    // The repaint's foot is its own, with what makes one.
    <PanelHeader title={t(TITLES[panel])} onDone={page === "repaint" ? onClose : null}>
      {actions}
    </PanelHeader>
  );
  return (
    <div
      className="pointer-events-none absolute z-20 flex flex-row-reverse gap-2"
      style={{ right: LAYERS_PANEL_EDGE, top: LAYERS_PANEL_EDGE, bottom: LAYERS_PANEL_EDGE, width: RIGHT_CARDS_WIDTH }}
    >
      {/* On the right of the panel, and before it for the keys: what it opens comes next. */}
      <PhotoRail
        at={railKeyOf(panel)}
        canOpen={canOpen}
        lacking={lackingPages()}
        lockedHint={lockedHint}
        unfit={unfit}
        isRepainting={isRepainting}
        onOpen={onOpen}
        onClose={onClose}
      />
      <PanelChrome ref={cardRef} isShown={panel !== null}>
        {/* The panel's root says which it is (data-editor-panel): a column of the card's
            height. AI Repaint, below, has one of its own. */}
        {children && (
          <div className="flex h-full flex-col" data-editor-panel={panel} inert={!isReady}>
            {header}
            {children}
            {(page === "cutout" || page === "stickers") && <PanelFooter onDone={onClose} />}
          </div>
        )}
        {repaint && (
          <div className={page === "repaint" ? "flex h-full flex-col" : "hidden"} data-editor-panel={page === "repaint" ? panel : undefined} inert={!isReady}>
            {page === "repaint" && header}
            {repaint}
          </div>
        )}
      </PanelChrome>
    </div>
  );
}
