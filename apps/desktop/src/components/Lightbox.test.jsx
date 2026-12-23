// What the lightbox's pencil says it opens. The details, which know, come after the photo.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Lightbox from "./Lightbox";

vi.mock("react-i18next", async (original) => ({ ...(await original()), useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }) }));
vi.mock("../api/client", () => ({ bridge: () => ({}), invoke: () => new Promise(() => {}) }));
vi.mock("../hooks/useOnDemandHdPreviews", () => ({ needsOnDemandHd: () => false, useOnDemandHdPreview: () => null }));

const items = ["a", "b"].map((id) => ({ asset_id: id, asset_type: "image", image_path: `/photos/${id}.jpg`, modified_time: 1 }));
const EDITS = { assetId: "a", word: null, primary: "original", canEditOriginal: true };
const labels = (editedFrom, currentIndex = 0) => {
  const markup = renderToStaticMarkup(<Lightbox open items={items} currentIndex={currentIndex} onEdit={() => {}} onClose={() => {}} editedFrom={editedFrom} />);
  return [...markup.matchAll(/aria-label="([^"]*)"/g)].map(([, label]) => label).filter((label) => /^(lightbox\.edit$|editedFrom\.)/.test(label));
};

it("names the original only where that is what opens, and only of the photo on screen", () => {
  expect(labels(EDITS)).toEqual(["editedFrom.original"]);
  expect(labels(EDITS, 1)).toEqual(["lightbox.edit"]);
  expect(labels(null)).toEqual(["lightbox.edit"]);
  expect(labels({ ...EDITS, word: "changed", primary: "file" })).toEqual(["lightbox.edit"]);
  expect(labels({ ...EDITS, word: "offline", canEditOriginal: false })).toEqual(["lightbox.edit"]);
});
