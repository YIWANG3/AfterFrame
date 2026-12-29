import { describe, expect, it } from "vitest";
import { WORDS_READ, WORDS_SHOWN, resultsOf, sectionsOf } from "./photoSearchLogic";

const rows = (...ids) => ids.map((asset_id) => ({ asset_id }));
const many = (count) => Array.from({ length: count }, (_, i) => ({ asset_id: `w${i}` }));

describe("the results of words and pictures", () => {
  it("shows the words first and the strong pictures after them, each photo once", () => {
    const results = resultsOf(rows("a", "b"), { ids: ["b", "c", "d", "e"], strong: 3 });
    expect(results).toMatchObject({ ids: ["a", "b", "c", "d"], strongIds: ["c", "d"], weaker: false, words: 2, moreWords: false });
    expect(results.pictureIds).toEqual(["c", "d", "e"]);
  });

  it("adds the weaker ones when asked, in the same order", () => {
    expect(resultsOf(rows("a"), { ids: ["c", "d", "e"], strong: 1 }, { weaker: true }).ids).toEqual(["a", "c", "d", "e"]);
  });

  it("shows the nearest there are when nothing else was found, and says so", () => {
    expect(resultsOf([], { ids: ["c", "d"], strong: 0 })).toMatchObject({ ids: ["c", "d"], strongIds: [], weaker: true });
    // With words to show, weak pictures wait to be asked for.
    expect(resultsOf(rows("a"), { ids: ["c", "d"], strong: 0 })).toMatchObject({ ids: ["a"], weaker: false });
  });

  it("caps the words so that the pictures stay in reach, and a match beyond the cap still counts as a picture", () => {
    const results = resultsOf(many(WORDS_READ), { ids: ["w30", "p"], strong: 2 });
    expect(results.wordIds).toHaveLength(WORDS_SHOWN);
    expect(results.ids.slice(-2)).toEqual(["w30", "p"]);
    expect(results).toMatchObject({ words: WORDS_READ, moreWords: true });
  });
});

describe("the grid's sections", () => {
  it("follows the photos still there, and leaves out an empty words section only", () => {
    const reference = { query: "snow", wordIds: ["a", "b"] };
    const keys = (items) => sectionsOf(items, reference).map((section) => [section.key, section.items.map((item) => item.asset_id)]);
    expect(keys(rows("a", "b", "c"))).toEqual([["words", ["a", "b"]], ["pictures", ["c"]]]);
    expect(keys(rows("b"))).toEqual([["words", ["b"]], ["pictures", []]]);
    expect(keys(rows("c"))).toEqual([["pictures", ["c"]]]);
  });

  it("is only for a search of words and pictures", () => {
    expect(sectionsOf(rows("a"), null)).toBeNull();
    expect(sectionsOf(rows("a"), { thumbnail: "…" })).toBeNull();
  });
});
