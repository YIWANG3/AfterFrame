import { beforeEach, describe, expect, it } from "vitest";
import { catalogMethods } from "./catalog";
import { collectionMethods } from "./collections";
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
    expect(found).toMatchObject({ words: "", filters: [{ name_contains: ["6707", "B0016108.JPG", "9999"] }], none: false, list: { limit: 50 } });
    expect(found.list.keywords.map(({ keyword, count }) => [keyword, count])).toEqual([["6707", 1], ["B0016108.JPG", 1], ["9999", 0]]);
    const shown = await catalogMethods.browseImages({ search: { words: found.words, filters: found.filters } });
    expect(shown.map((row) => row.asset_id).sort()).toEqual(["0Y1A6707-9", "B0016108"]);
    expect((await catalogMethods.find({ text: "6707 0016108", place: { status: "rated" } })).list.keywords.map(({ count }) => count)).toEqual([1, 0]);
  });

  // What the grid shows of a text: a list's names, or the words.
  const shown = async (text) => {
    const { words, filters, none, list } = await catalogMethods.find({ text });
    return (await catalogMethods.browseImages({ search: list ? { words, filters, none } : words })).map((row) => row.stem).sort();
  };

  it("takes a whole name for all of a name, alone and in a list", async () => {
    assets.splice(0, assets.length, ...["IMG_1723", "IMG_17234", "IMG_1746", "IMG_1723 (2)", "2025年猫"].map((stem) => photo(stem)));
    for (const [text, stems] of [
      ["IMG_1723.jpg IMG_1746.jpg", ["IMG_1723", "IMG_1746"]], ["IMG_1723.3FR img_1746.CR3", ["IMG_1723", "IMG_1746"]], ["1723 1746", ["IMG_1723", "IMG_1723 (2)", "IMG_17234", "IMG_1746"]],
      ["2025年猫.jpg IMG_1746.jpg", ["2025年猫", "IMG_1746"]], ["IMG_1723.jpg", ["IMG_1723"]], ["IMG_1723.CR3", ["IMG_1723"]], ["1723.jpg", []], ["IMG_1723.jpg cat", []],
    ]) expect(await shown(text), text).toEqual(stems);
  });

  it("takes a name for one with its spaces, in marks or as the library has it", async () => {
    assets.splice(0, assets.length, ...["B0016108", "B0016108 (2)", "B0016108 (20)", "IMG 1723 1746", "IMG_1746"].map((stem) => photo(stem)));
    for (const [text, stems] of [
      ['"B0016108 (2).jpg"', ["B0016108 (2)"]], ["B0016108 (2).jpg", ["B0016108 (2)"]], ["“B0016108 (2).CR3”", ["B0016108 (2)"]], ["B0016108.jpg", ["B0016108"]], ['"B0016108 (3).jpg"', []],
      ['"IMG 1723 1746.jpg" IMG_1746.jpg', ["IMG 1723 1746", "IMG_1746"]], ["IMG 1723 1746.jpg，IMG_1746.jpg", ["IMG 1723 1746", "IMG_1746"]], ["img 1723 1746.JPG", ["IMG 1723 1746"]],
      ['"IMG 1723 1746.jpg" "B0016108 (2).jpg"', ["B0016108 (2)", "IMG 1723 1746"]], ["IMG 1723 1746.jpg cat", []],
    ]) expect(await shown(text), text).toEqual(stems);
    expect((await catalogMethods.find({ text: '"IMG 1723 1746.jpg" IMG_1746.jpg' })).list.keywords.map(({ keyword, count }) => [keyword, count])).toEqual([["IMG 1723 1746.jpg", 1], ["IMG_1746.jpg", 1]]);
  });

  it("takes a name alone for the same as in a list, whatever its letters", async () => {
    const apart = (text) => text.normalize("NFD");
    assets.splice(0, assets.length, ...["CAFÉ 1723", "café 1723", apart("Café 1818"), "Été", "été", "IMG_1746"].map((stem) => photo(stem)));
    for (const [name, stem] of [["CAFÉ 1723.jpg", "CAFÉ 1723"], ["CafÉ 1723.jpg", "CAFÉ 1723"], ["café 1723.jpg", "café 1723"], ["Café 1818.jpg", apart("Café 1818")], [apart("Café 1818.CR3"), apart("Café 1818")], ["Été.jpg", "Été"], ["été.jpg", "été"]]) {
      expect(await shown(name), name).toEqual([stem]);
      expect(await shown(`"${name}"`), name).toEqual([stem]);
      expect(await shown(`${name} IMG_1746.jpg`), name).toEqual([stem, "IMG_1746"].sort());
    }
    expect(await shown("CAFÉ")).toEqual(["CAFÉ 1723", "café 1723"]);
  });

  it("takes wide letters for narrow ones, but not in the name of a file that is there", async () => {
    assets.splice(0, assets.length, ...["DSC_1723", "ＤＳＣ_1723", "IMG_1746", "ＩＭＧ １７５４"].map((stem) => photo(stem)));
    for (const [text, stems] of [
      ["１７２３ １７４６", ["DSC_1723", "IMG_1746", "ＤＳＣ_1723"]], ["1723 1754", ["DSC_1723", "ＤＳＣ_1723", "ＩＭＧ １７５４"]], ["ＩＭＧ_1746.jpg", ["IMG_1746"]],
      ["DSC_1723.jpg", ["DSC_1723"]], ["ＤＳＣ_1723.jpg", ["ＤＳＣ_1723"]], ["ＤＳＣ_1723.jpg ＩＭＧ_1746.ＪＰＧ", ["IMG_1746", "ＤＳＣ_1723"]], ["DSC_1723.jpg IMG_1746.jpg", ["DSC_1723", "IMG_1746"]],
      ["ＩＭＧ １７５４.jpg", ["ＩＭＧ １７５４"]], ["ＩＭＧ １７５４.jpg，ＤＳＣ_1723.jpg", ["ＤＳＣ_1723", "ＩＭＧ １７５４"]],
    ]) expect(await shown(text), text).toEqual([...stems].sort());
  });

  it("finds a photo's place among the ones a folder shows", async () => {
    const folder = await collectionMethods.createCollection("trip");
    await collectionMethods.collectionAddItems(folder.collection_id, assets.map((one) => one.asset_id));
    const scope = { collectionId: folder.collection_id, search: "0016108" };
    expect(await catalogMethods.locateImageAsset({ assetId: "B0016108", ...scope })).toEqual({ index: 0 });
    expect(await catalogMethods.locateImageAsset({ assetId: "001-red", ...scope })).toEqual({ index: null });
  });

  it("leaves out the names taken off a list, and what is left is one still", async () => {
    assets.splice(0, assets.length, ...["IMG_1723", "DSC_1723", "IMG_1746"].map((stem) => photo(stem)));
    const found = await catalogMethods.find({ text: "1723 1746", ignore: ["name:1723"] });
    expect(found).toMatchObject({ filters: [{ name_contains: ["1746"] }], list: { keywords: [{ keyword: "1746", count: 1 }] } });
    expect((await catalogMethods.browseImages({ search: found })).map((row) => row.stem)).toEqual(["IMG_1746"]);
  });

  it("shows nothing of a list with nothing but names that are of too many", async () => {
    assets.splice(0, assets.length, ...Array.from({ length: 51 }, (_, number) => photo(`IMG_1234_${number + 10}`)));
    expect(await shown("1234 9988")).toEqual([]);
    expect(await shown("1234 IMG_1234")).toEqual([]);
    expect(await catalogMethods.find({ text: "1234 IMG_1234" })).toMatchObject({ filters: [], none: true });
    expect(await shown("1234 IMG_1234_10.jpg")).toEqual(["IMG_1234_10"]);
  });

  it("takes a message for a list when the user says so", async () => {
    expect((await catalogMethods.find({ text: "昨天的 6707 和 0016108", asList: true })).list.keywords).toHaveLength(2);
    expect((await catalogMethods.find({ text: "red", asList: true })).list).toBe(null);
  });
});
