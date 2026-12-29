// The compare: each side has its small picture under it until its own is read, both moved as one;
// and what the gallery gives it as those.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../testing/hookHost";
import { localFileUrl } from "../utils/format";
import GalleryCompare from "./GalleryCompare";
import BeforeAfterCompare from "./editor/BeforeAfterCompare";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false, getMediaServerPort: () => 0 } }));
vi.mock("../hooks/usePref", () => ({ usePref: (_key, initial) => [initial, () => {}] }));
vi.mock("../hooks/useOnDemandHdPreviews", () => ({ useOnDemandHdPreview: () => null }));

const PATHS = { beforePath: "/p/before.jpg", afterPath: "/p/after.jpg", labels: ["Before", "After"], onClose() {} };

// The compare, with its two sides each drawn on its own.
function compare(props) {
  const host = hookHost(BeforeAfterCompare, { ...PATHS, ...props });
  const given = () => elementsOf(host.tree).filter((el) => el.props.src && el.props.label).map((el) => [el.type, el.props]);
  const cells = given().map(([type, cell]) => hookHost(type, cell));
  const pictures = (i) => Object.fromEntries(elementsOf(cells[i].tree).filter((el) => el.type === "img").map((el) => [el.props["data-testid"], el.props]));
  return {
    pictures, cell: (i) => cells[i].tree.props,
    render(patch) { host.render(patch); given().forEach(([, cell], i) => cells[i].render(cell)); },
  };
}
const PREVIEWS = ["/small/before.jpg", "/small/after.jpg"];
const isHidden = (picture) => picture.style.visibility === "hidden";

describe("a side of the compare", () => {
  it("has its small picture from the start, and its own over it once all of it is read", () => {
    const { pictures, render } = compare({ previews: PREVIEWS });
    const [before, after] = [pictures(0), pictures(1)];
    expect([before, after].map((side) => side["compare-preview"].src)).toEqual(PREVIEWS.map((path) => localFileUrl(path)));
    expect([before, after].map((side) => [side["compare-image"].src, side["compare-image"].alt, isHidden(side["compare-image"])])).toEqual([
      [localFileUrl("/p/before.jpg"), "Before", true], [localFileUrl("/p/after.jpg"), "After", true],
    ]);
    before["compare-image"].onLoad();
    render();
    expect([0, 1].map((i) => isHidden(pictures(i)["compare-image"]))).toEqual([false, true]);
  });

  it("waits again as it is another photo's", () => {
    const { pictures, render } = compare({ previews: PREVIEWS });
    pictures(0)["compare-image"].onLoad();
    render({ beforePath: "/p/other.jpg", previews: ["/small/other.jpg", PREVIEWS[1]] });
    expect([pictures(0)["compare-preview"].src, isHidden(pictures(0)["compare-image"])]).toEqual([localFileUrl("/small/other.jpg"), true]);
  });

  it("with no small picture, or one that is its own, shows its own as it comes", () => {
    for (const previews of [undefined, [null, null], [PATHS.beforePath, PATHS.afterPath]]) {
      const { pictures } = compare({ previews });
      expect([0, 1].map((i) => [pictures(i)["compare-preview"], isHidden(pictures(i)["compare-image"])])).toEqual(Array(2).fill([undefined, false]));
    }
  });

  // One that is only seen is not read out as a second picture.
  it("is one picture to a screen reader", () => {
    const { "compare-preview": small } = compare({ previews: PREVIEWS }).pictures(0);
    expect([small.alt, small["aria-hidden"]]).toEqual(["", "true"]);
  });

  it("moves with its small picture and with the other side", () => {
    const { pictures, cell, render } = compare({ previews: PREVIEWS });
    const held = { setPointerCapture() {}, hasPointerCapture: () => false };
    cell(0).onPointerDown({ preventDefault() {}, currentTarget: held, pointerId: 1, clientX: 10, clientY: 10 });
    cell(0).onPointerMove({ clientX: 40, clientY: 5 });
    render();
    const moves = [0, 1].flatMap((i) => Object.values(pictures(i))).map(({ style }) => style.transform);
    expect(moves).toEqual(Array(4).fill("translate(30px, -5px) scale(1)"));
  });
});

describe("the gallery's compare", () => {
  const photo = (id, more) => ({ asset_id: id, stem: id, image_path: `/p/${id}.jpg`, ...more });
  const previewsOf = (...items) => hookHost(GalleryCompare, { items, onClose() {} }).tree.props.previews;

  it("gives each side the preview the library made of it, whichever kind it has", () => {
    expect(previewsOf(photo("a", { preview_path: "/s/a.webp", image_preview_path: "/s/a2.webp" }), photo("b", { image_preview_path: "/s/b.webp", raw_preview_path: "/s/b2.webp" }))).toEqual(["/s/a.webp", "/s/b.webp"]);
    expect(previewsOf(photo("raw", { image_path: null, raw_path: "/p/raw.cr3", raw_preview_path: "/s/raw.webp" }), photo("none"))).toEqual(["/s/raw.webp", undefined]);
  });
});
