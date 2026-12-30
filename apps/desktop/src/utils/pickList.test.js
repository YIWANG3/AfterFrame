import { describe, expect, it } from "vitest";
import names from "../../../../tests/disk_names.json";
import { MAX_KEYWORDS, listedNames, looksLikePickList, onOneLine, parsePickList, pickStatus, pickedAssetIds } from "./pickList";

describe("parsePickList", () => {
  it("reads the numbers whatever separates them", () => {
    const picks = ["1723", "1746", "1754"];
    for (const text of [
      "1723 1746 1754",
      "1723,1746,1754",
      "1723，1746、1754",
      "1723 | 1746 | 1754",
      "1723|1746|1754",
      "1723\n1746\r\n1754\n",
      "1723;1746；1754。",
      "1723/1746\\1754",
      "1723和1746还有1754",
      "1723-1746-1754",
      "1723.1746.1754",
      "  1723\t1746   1754  ",
    ]) expect(parsePickList(text), JSON.stringify(text)).toEqual(picks);
  });

  it("reads them out of a sentence", () => {
    expect(parsePickList("这几张：B0001723.3FR 1746 还有1754 谢谢~")).toEqual(["B0001723", "1746", "1754"]);
    expect(parsePickList("要这些 👉 01442，01446，01454，谢谢老师🙏")).toEqual(["01442", "01446", "01454"]);
    expect(parsePickList("Please send DSC01442 and DSC01446, thanks!")).toEqual(["DSC01442", "DSC01446"]);
  });

  it("takes the extension off a file name", () => {
    expect(parsePickList("B0001723.3FR IMG_1754.jpeg DSC01442.ARW 0099.CR3 P1000123.RW2 clip_0042.mp4"))
      .toEqual(["B0001723", "IMG_1754", "DSC01442", "0099", "P1000123", "clip_0042"]);
    // A dot between two numbers separates them.
    expect(parsePickList("1723.1746")).toEqual(["1723", "1746"]);
  });

  it("keeps the leading zeros and the case as written", () => {
    expect(parsePickList("01442 dsc01446 DSC01454")).toEqual(["01442", "dsc01446", "DSC01454"]);
  });

  it("reads full-width digits and letters", () => {
    expect(parsePickList("１７２３，ＤＳＣ０１４４２")).toEqual(["1723", "DSC01442"]);
  });

  it("leaves out what names no photo", () => {
    // Words, a count, a timestamp's pieces, a lone prefix.
    expect(parsePickList("共12张 14:32 IMG 谢谢 ok _ __")).toEqual([]);
    expect(parsePickList("")).toEqual([]);
    expect(parsePickList(null)).toEqual([]);
  });

  it("takes one path for a path and several for a list", () => {
    for (const name of names.one) {
      for (const text of [name, `"${name}"`, `“${name}”`, ` ${name}\n`]) expect(looksLikePickList(text), text).toBe(false);
    }
    for (const name of ['"2025-01-02 1234.jpg"', "“IMG 1234 5678.3FR”"]) expect(looksLikePickList(name), name).toBe(false);
    for (const [before, name, after] of names.with_words) {
      for (const text of [`${before}"${name}"${after}`, `${before}“${name}”${after}`]) expect(looksLikePickList(text), text).toBe(false);
    }
    // Without quotation marks too, where nothing else can be meant.
    for (const text of ["My IMG_1234-5678.jpg", "IMG_1234-5678.jpg cat", "2025年 四星 IMG_1234-5678.jpg", "/My Photos/100CANON/IMG_1234.JPG 四星"]) expect(looksLikePickList(text), text).toBe(false);
    for (const list of [...names.several, "1723/1746/1754", '"IMG_1234.jpg" "IMG_1240.jpg"']) expect(looksLikePickList(list), list).toBe(true);
  });

  it("takes no file's name apart", () => {
    expect(parsePickList("IMG_1234-5678.jpg 1754，/My Photos/100CANON/IMG_1240.JPG")).toEqual(["IMG_1234-5678", "1754", "IMG_1240"]);
    expect(parsePickList('"D:\\2025 11\\1234 5678.jpg" "1234 5679.jpg"')).toEqual(["1234 5678", "1234 5679"]);
    expect(parsePickList("还有B0016108.JPG、2025年猫.jpg 1723-1746")).toEqual(["B0016108", "2025", "1723", "1746"]);
    // Two names run together are two.
    expect(parsePickList("B0001723.3FR和B0001724.3FR")).toEqual(["B0001723", "B0001724"]);
  });

  it("reads what is pasted by mistake as fast as anything else", () => {
    const pasted = ["a.b.c.", "a", "/a b/c ", "/x/", '"abc ', "_", "1", " ", "word ", "a.jpg", "。", "/a/ "].map((piece) => `/a/${piece.repeat(20_000)}`);
    pasted.push(...pasted.map((text) => text.slice(3)));
    const started = performance.now();
    for (const text of pasted) looksLikePickList(text);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("lists a keyword once, whatever its case", () => {
    expect(parsePickList("1723 1723, dsc01442 DSC01442 1723")).toEqual(["1723", "dsc01442"]);
  });

  it("stops at a client's worth of keywords", () => {
    const text = Array.from({ length: MAX_KEYWORDS + 40 }, (_, index) => String(10000 + index)).join(" ");
    expect(parsePickList(text)).toHaveLength(MAX_KEYWORDS);
  });
});

describe("telling a list from words to search for", () => {
  it("takes two numbers or file names, however they come", () => {
    for (const text of [
      "1723 1746", "1723，1746、1754", "002 003", "001-red 002", "IMG_0695 B0016108.JPG",
      "这几张：B0016108.JPG 6707 | 0695，还有9999 和 001", "20240512_103355 20240512_103401",
      // Numbers that could be years, among numbers and nothing else.
      "1723 2024", "2001 2002 2003",
    ]) expect(looksLikePickList(text), text).toBe(true);
  });

  it("leaves words, years, cameras and lenses to the search", () => {
    for (const text of [
      "", "red", "1723", "DSC_0012 夜景", "京都 Blue Moon DSC_0012 100%! --status",
      "2024 2025", "2024年到2025年的照片", "summer of 2023, 2024 and 2025",
      "Canon R5M2 2025", "Fixture X2D 2025", "R5M2 X2D", "2025年用哈苏拍的四星以上的蓝色夜空下的铁塔",
      "100-400mm", "RF 100-400 2024", "RF100-500mm", "Canon RF100-500mm F4.5-7.1L", "F2.8 100.5mm", "sigma 150 - 600", "iPhone15 2024",
    ]) expect(looksLikePickList(text), text).toBe(false);
  });

  it("puts a pasted column on one line", () => {
    expect(onOneLine(" 1723\n1746\r\n\t1754 \n")).toBe("1723, 1746, 1754");
    expect(onOneLine("snow  at night")).toBe("snow  at night");
  });
});

describe("what a lookup found", () => {
  const match = (id) => ({ asset_id: id, file_name: `${id}.jpg` });
  const entries = [
    { keyword: "1723", count: 1, matches: [match("a")] },
    { keyword: "1746", count: 2, matches: [match("b"), match("c")] },
    { keyword: "1999", count: 0, matches: [] },
    { keyword: "100", count: 60, matches: [match("a"), match("z")] },
    { keyword: "B0001723", count: 1, matches: [match("a")] },
  ];

  it("names each keyword's case", () => {
    expect(entries.map((entry) => pickStatus(entry, 50))).toEqual(["one", "many", "none", "broad", "one"]);
    expect(pickStatus({ keyword: "x", count: 50, matches: [] }, 50)).toBe("many");
  });

  it("gathers each photo once, without the keywords that are too broad", () => {
    expect(pickedAssetIds(entries, 50)).toEqual(["a", "b", "c"]);
  });

  it("narrows the grid to the names that found photos, and to nothing when none did", () => {
    expect(listedNames(entries, 50)).toEqual(["1723", "1746", "B0001723"]);
    expect(listedNames(entries.slice(2, 4), 50)).toEqual(["1999", "100"]);
    expect(listedNames([], 50)).toEqual([]);
  });
});
