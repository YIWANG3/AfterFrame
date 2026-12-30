import { beforeEach, describe, expect, it } from "vitest";
import { catalogMethods } from "./catalog";
import { assets } from "./state";

const photo = (stem, patch) => ({ asset_id: stem, stem, file_name: `${stem}.jpg`, app_rating: 0, tags: [], image_metadata: {}, ...patch });

// Without the sidecar: words, or a list of names and nothing else.
describe("the search box in the browser", () => {
  beforeEach(() => { assets.splice(0, assets.length, photo("001-red"), photo("0Y1A6707-9", { app_rating: 5 }), photo("B0016108")); });

  it("looks a sentence up as words, and says how many numbers are in it", async () => {
    for (const [text, names] of [["red", 0], ["2024 2025", 2], ["Canon R5M2 2025", 2], ["昨天的 6707 和 0016108", 2], ["1723", 1]]) {
      expect(await catalogMethods.find({ text }), text).toMatchObject({ words: text, filters: [], list: null, plain: true, names });
    }
  });

  it("looks each name of a list up in the place on screen", async () => {
    const found = await catalogMethods.find({ text: "6707, B0016108.JPG；9999", place: { status: "all" } });
    expect(found).toMatchObject({ words: "", filters: [{ name_contains: ["6707", "B0016108"] }], list: { limit: 50 } });
    expect(found.list.keywords.map(({ keyword, count }) => [keyword, count])).toEqual([["6707", 1], ["B0016108", 1], ["9999", 0]]);
    const shown = await catalogMethods.browseImages({ search: { words: found.words, filters: found.filters } });
    expect(shown.map((row) => row.asset_id).sort()).toEqual(["0Y1A6707-9", "B0016108"]);
    expect((await catalogMethods.find({ text: "6707 0016108", place: { status: "rated" } })).filters).toEqual([{ name_contains: ["6707"] }]);
  });

  it("takes a message for a list when the user says so", async () => {
    expect((await catalogMethods.find({ text: "昨天的 6707 和 0016108", asList: true })).list.keywords).toHaveLength(2);
    expect((await catalogMethods.find({ text: "red", asList: true })).list).toBe(null);
  });
});
