import { describe, expect, it } from "vitest";
import { contactLayout, groupRuns, LABEL_WIDTH } from "./contactLayout";
import {
  CAPTION_HEIGHT, GAP, SECTION_FOOT, SECTION_HEAD, VIEW_PADDING,
  buildGalleryGridLayout, buildGridLayout, buildJustifiedGalleryLayout, buildTileLayout, buildWaterfallLayout, stackSections,
} from "./galleryLayout";

const photo = (id, width, height, shape) => ({ asset_id: id, image_metadata: { width, height }, display_shape: shape });
const landscape = (id) => photo(id, 4000, 3000);
const portrait = (id) => photo(id, 3000, 4000);

describe("dense gallery rows", () => {
  it.each([["name-asc", 40, 2], ["similar", 96, 2], ["rating-desc", 24, 1], ["similar", 8, 0]])(
    "fills the available width at %s and %i px, with the same columns on a partial row",
    (sort, size, gap) => {
      const start = sort === "similar" ? 0 : LABEL_WIDTH;
      const width = 637;
      const columns = Math.floor((width - start - 2 * VIEW_PADDING) / size);
      const items = Array.from({ length: columns + 2 }, (_, i) => landscape(i));
      const { positions } = contactLayout(items, width, 0, size, sort, groupRuns(items, sort));
      const row = positions.slice(0, columns);
      expect(row[0].left).toBe(start);
      expect(row.at(-1).left + row.at(-1).width).toBe(width - 2 * VIEW_PADDING);
      row.forEach((cell, i) => {
        expect(Math.abs(cell.width - cell.imgHeight)).toBeLessThanOrEqual(1);
        if (i) expect(cell.left - row[i - 1].left - row[i - 1].width).toBe(gap);
      });
      expect(positions[columns].top).toBe(row[0].imgHeight + gap);
      expect(positions[columns + 1]).toMatchObject({ left: row[1].left, width: row[1].width });
    },
  );

  it("measures the fitted year with the same spacing as the drawn rows", () => {
    const items = Array.from({ length: 400 }, (_, i) => landscape(i));
    const runs = [{ year: "2026", month: 1, start: 0, count: 400 }];
    const { positions, totalHeight } = contactLayout(items, 708, 512, 0, "captured-desc", runs);
    const last = positions.at(-1);
    expect(totalHeight).toBeLessThanOrEqual(512);
    expect(last.top + last.imgHeight).toBeLessThanOrEqual(totalHeight);
    expect(totalHeight - last.top - last.imgHeight).toBeLessThanOrEqual(2);
  });
});

describe("buildGridLayout", () => {
  it("is null without a width", () => {
    expect(buildGridLayout([landscape("a")], 0, 200, 12, 4 / 3, 42, 8)).toBeNull();
  });

  it("fits as many columns as the thumb size allows and stretches the cells to the width", () => {
    const items = [landscape("a"), landscape("b"), landscape("c")];
    const layout = buildGridLayout(items, 516, 200, 12, 4 / 3, 42, 8);
    // 516 - 2*8 = 500 wide: two 200px columns + a 12px gap fit, three don't.
    expect(layout.positions.map((p) => p.left)).toEqual([0, 256, 0]);
    expect(layout.positions[0].width).toBe(244);
    expect(layout.positions[0].imgHeight).toBe(183);
    expect(layout.positions[2].top).toBe(183 + 42 + 12);
    expect(layout.totalHeight).toBe(2 * (183 + 42) + 12);
  });

  it("never goes below one column", () => {
    const layout = buildGridLayout([landscape("a")], 100, 200, 12, 4 / 3, 42, 8);
    expect(layout.positions).toHaveLength(1);
    expect(layout.positions[0].width).toBe(200);
  });

  it("grid cards carry a caption, tiles do not", () => {
    const items = [landscape("a")];
    expect(buildGalleryGridLayout(items, 400, 200).positions[0].captionHeight).toBe(CAPTION_HEIGHT);
    expect(buildTileLayout(items, 400, 200).positions[0].captionHeight).toBe(0);
  });
});

describe("buildWaterfallLayout", () => {
  it("sends each photo to the shortest column at its own aspect", () => {
    const items = [portrait("tall"), landscape("wide"), landscape("next")];
    const layout = buildWaterfallLayout(items, 416 + VIEW_PADDING * 2, 200);
    // Two 202px columns. The portrait makes column 0 tall, so the third
    // photo lands under the landscape in column 1.
    const [tall, wide, next] = layout.positions;
    expect(tall.left).toBe(0);
    expect(wide.left).toBe(202 + GAP);
    expect(next.left).toBe(wide.left);
    expect(next.top).toBe(wide.imgHeight + CAPTION_HEIGHT + GAP);
    expect(tall.imgHeight).toBeCloseTo(202 * 4 / 3);
    expect(layout.totalHeight).toBe(Math.max(tall.imgHeight + CAPTION_HEIGHT, next.top + next.imgHeight + CAPTION_HEIGHT));
  });

  it("turns a photo its display shape says is upright", () => {
    const layout = buildWaterfallLayout([photo("a", 4000, 3000, "portrait")], 300, 200);
    expect(layout.positions[0].imgHeight).toBeCloseTo(284 * 4 / 3);
  });
});

describe("buildJustifiedGalleryLayout", () => {
  it("is null without a width or without items", () => {
    expect(buildJustifiedGalleryLayout([landscape("a")], 0, 200)).toBeNull();
    expect(buildJustifiedGalleryLayout([], 800, 200)).toBeNull();
  });

  it("lays rows out with caption room, and reports each row's top and bottom", () => {
    const items = [landscape("a"), landscape("b"), portrait("c"), landscape("d"), landscape("e"), landscape("f")];
    const layout = buildJustifiedGalleryLayout(items, 700, 200);
    expect(layout.positions).toHaveLength(items.length);
    expect(layout.rowTops.length).toBe(layout.rowBottoms.length);
    expect(layout.rowTops.length).toBeGreaterThan(1);
    for (let i = 0; i < layout.rowTops.length; i += 1) {
      expect(layout.rowBottoms[i]).toBeGreaterThan(layout.rowTops[i]);
      if (i > 0) expect(layout.rowTops[i]).toBeGreaterThanOrEqual(layout.rowBottoms[i - 1]);
    }
    expect(layout.containerHeight).toBeGreaterThanOrEqual(layout.rowBottoms.at(-1));
  });
});

// Hiding the sidebar gives the grid `gained` more pixels.
describe("the width a hidden sidebar leaves", () => {
  const items = Array.from({ length: 40 }, (_, i) => (i % 3 ? landscape(i) : portrait(i)));
  const [narrow, gained] = [900, 240];

  it.each([["grid", buildGalleryGridLayout], ["tiles", buildTileLayout], ["waterfall", buildWaterfallLayout]])(
    "%s keeps its columns and widens them to the edge", (_, build) => {
      const lefts = (layout) => new Set(layout.positions.map((entry) => Math.round(entry.left))).size;
      const before = build(items, narrow, 160);
      const after = build(items, narrow + gained, 160, gained);
      expect(lefts(after)).toBe(lefts(before));
      expect(Math.max(...after.positions.map((entry) => entry.left + entry.width))).toBeCloseTo(narrow + gained - VIEW_PADDING * 2);
      // Without it the same width has room for more of them.
      expect(lefts(build(items, narrow + gained, 160))).toBeGreaterThan(lefts(before));
    },
  );

  it("justified keeps every row's photos, each row still full and clear of the next", () => {
    const rowsOf = (layout) => layout.rowTops.map((top) => layout.positions.filter((entry) => entry.top === top).map((entry) => entry.item.asset_id));
    const before = buildJustifiedGalleryLayout(items, narrow, 200);
    const after = buildJustifiedGalleryLayout(items, narrow + gained, 200, gained);
    expect(rowsOf(after)).toEqual(rowsOf(before));
    const first = after.positions.filter((entry) => entry.top === after.rowTops[0]);
    expect(first.at(-1).left + first.at(-1).width).toBeCloseTo(narrow + gained - VIEW_PADDING * 2, 0);
    for (let i = 1; i < after.rowTops.length; i += 1) expect(after.rowTops[i]).toBeGreaterThanOrEqual(after.rowBottoms[i - 1]);
    expect(after.containerHeight).toBeGreaterThanOrEqual(after.rowBottoms.at(-1));
  });
});

describe("runs of photos under lines of their own", () => {
  const words = Array.from({ length: 3 }, (_, i) => landscape(`w${i}`));
  const pictures = Array.from({ length: 7 }, (_, i) => (i % 2 ? portrait : landscape)(`p${i}`));

  it.each([["grid", buildGalleryGridLayout], ["tiles", buildTileLayout], ["justified", buildJustifiedGalleryLayout], ["waterfall", buildWaterfallLayout]])(
    "%s lays each run out below its line, in the items' order",
    (_, build) => {
      const { positions, lines, totalHeight } = stackSections(
        [{ key: "words", items: words }, { key: "pictures", items: pictures, foot: true }], (items) => build(items, 900, 200));
      expect(positions.map((entry) => entry.item.asset_id)).toEqual([...words, ...pictures].map((item) => item.asset_id));
      const [first, second] = lines;
      expect(first).toEqual({ key: "words", top: 0 });
      const bottom = (entries) => Math.max(...entries.map((entry) => entry.top + (entry.imgHeight ?? entry.height)));
      expect(Math.min(...positions.slice(0, 3).map((entry) => entry.top))).toBeGreaterThanOrEqual(SECTION_HEAD);
      expect(second.top).toBeGreaterThanOrEqual(bottom(positions.slice(0, 3)));
      expect(Math.min(...positions.slice(3).map((entry) => entry.top))).toBeGreaterThanOrEqual(second.top + SECTION_HEAD);
      expect(second.foot).toBeGreaterThanOrEqual(bottom(positions.slice(3)));
      expect(totalHeight).toBe(second.foot + SECTION_FOOT);
    },
  );

  it("keeps the line of a run without photos", () => {
    const { positions, lines, totalHeight } = stackSections([{ key: "pictures", items: [] }], () => { throw new Error("nothing to lay out"); });
    expect(positions).toEqual([]);
    expect(lines).toEqual([{ key: "pictures", top: 0 }]);
    expect(totalHeight).toBe(SECTION_HEAD);
  });
});
