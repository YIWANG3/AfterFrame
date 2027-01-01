import { afterEach, describe, expect, it, vi } from "vitest";
import { contactLayout, groupRuns, LABEL_WIDTH } from "./contactLayout";
import {
  CAPTION_HEIGHT, GAP, VIEW_PADDING,
  buildGalleryGridLayout, buildGridLayout, buildJustifiedGalleryLayout, buildTileLayout, buildWaterfallLayout, keptCard,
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

describe("the months of the sheet", () => {
  afterEach(() => vi.unstubAllEnvs());
  const months = (zone, sort, item) => {
    vi.stubEnv("TZ", zone);
    return groupRuns([item], sort).map(({ year, month }) => `${year}-${month}`)[0];
  };

  it("are the reader's for what the catalog stamped in UTC, and the camera's for a photo", () => {
    const at = "2026-12-31 20:00:00";
    const early = "2027-01-01 01:00:00";
    for (const [sort, key] of [["imported-desc", "imported_at"], ["added-desc", "added_at"]]) {
      expect([months("Asia/Shanghai", sort, { [key]: at }), months("America/Los_Angeles", sort, { [key]: at })]).toEqual(["2027-1", "2026-12"]);
      expect([months("Asia/Shanghai", sort, { [key]: early }), months("America/Los_Angeles", sort, { [key]: early })]).toEqual(["2027-1", "2026-12"]);
    }
    const captured = (capture_time) => ["Asia/Shanghai", "America/Los_Angeles"].map((zone) => months(zone, "captured-desc", { image_metadata: { capture_time } }));
    expect(captured("2026-12-31T20:00:00")).toEqual(["2026-12", "2026-12"]);
    // A clip's time is an instant.
    expect(captured("2026-12-31T20:00:00Z")).toEqual(["2027-1", "2026-12"]);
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

describe("what stays at its height where the photos of a place changed", () => {
  const items = Array.from({ length: 60 }, (_, i) => (i % 3 ? landscape(`p${i}`) : portrait(`p${i}`)));
  const layouts = [["grid", buildGalleryGridLayout], ["tiles", buildTileLayout], ["justified", buildJustifiedGalleryLayout], ["waterfall", buildWaterfallLayout]];
  const view = { viewportHeight: 500 };
  const grid = (list) => buildGalleryGridLayout(list, 700, 160);
  const many = (count) => Array.from({ length: count }, (_, i) => landscape(`n${i}`));
  const at = (layout, id) => layout.positions.find((entry) => entry.item.asset_id === id);
  // With `id` selected, 100 px down the screen.
  const keptOf = (before, after, id, scroll = at(before, id).top - 100) => keptCard(before.positions, after.positions, { ...view, scroll, wanted: [id] });

  it.each(layouts)("is the selected one, as far down as a new one ahead pushed it: %s", (_, build) => {
    const before = build(items, 700, 160);
    const after = build([landscape("new"), ...items], 700, 160);
    for (const id of ["p30", "p31", "p32", "p33", "p34"]) {
      expect(keptOf(before, after, id)).toEqual({ id, by: at(after, id).top - at(before, id).top });
    }
  });
  it("is the one in the middle where the selected one is not on screen", () => {
    const before = grid(items);
    const row = at(before, "p4").top;
    expect(keptOf(before, grid([...many(4), ...items]), "p0", 2 * row)).toMatchObject({ by: row });
  });
  it("is the selected one also where the new one is among those on screen", () => {
    const before = grid(items);
    const after = grid([...items.slice(0, 31), landscape("new"), ...items.slice(31)]);
    for (const id of ["p30", "p31", "p35"]) expect(keptOf(before, after, id)).toEqual({ id, by: at(after, id).top - at(before, id).top });
    expect(keptOf(before, after, "p35").by).toBeGreaterThan(0);
  });
  it("is the selected one where another shape took it to the next row", () => {
    const before = buildJustifiedGalleryLayout(items, 700, 160);
    const moved = items.map((item, i) => (i === 30 ? photo("p30", 6000, 1200) : item));
    const after = buildJustifiedGalleryLayout(moved, 700, 160);
    const ids = items.slice(30, 36).map((item) => item.asset_id).filter((id) => at(after, id).top !== at(before, id).top);
    expect(ids).not.toEqual([]);
    for (const id of ids) expect(keptOf(before, after, id)).toEqual({ id, by: at(after, id).top - at(before, id).top });
  });
  it("is nothing where nothing on screen moved, and where photos ahead were deleted", () => {
    const before = grid(items);
    expect(keptOf(before, grid([...items, landscape("new")]), "p30")).toBeNull();
    expect(keptOf(before, grid(items.slice(5)), "p30")).toBeNull();
    expect(keptOf(before, grid([]), "p30")).toBeNull();
  });
  it("is the selected one wherever a search that answered again put it", () => {
    const before = grid([...items, landscape("new")]);
    const after = grid([landscape("new"), ...items]);
    const args = { ...view, scroll: at(before, "p34").top - 100, wanted: ["p34"] };
    expect(keptCard(before.positions, after.positions, args)).toBeNull();
    expect(keptCard(before.positions, after.positions, { ...args, reordered: true })).toEqual({ id: "p34", by: at(after, "p34").top - at(before, "p34").top });
  });
  it("is none of those that were given another place themselves", () => {
    const before = grid(items);
    const on = (item) => Number(item.asset_id.slice(1)) >= 16 && Number(item.asset_id.slice(1)) < 32;
    const moved = [...items.filter((item) => !on(item)), ...items.filter(on)];
    expect(keptOf(before, grid(moved), "p20")?.by ?? 0).toBe(0);
    // One of them, as new ones come in: the others stay.
    const one = [...items.filter((item) => item.asset_id !== "p20"), at(before, "p20").item];
    const kept = keptOf(before, grid([...many(5), ...one]), "p20");
    expect(kept.id).not.toBe("p20");
    expect(kept.by).toBeLessThanOrEqual(2 * at(before, "p4").top);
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
