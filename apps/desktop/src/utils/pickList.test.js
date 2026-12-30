import { describe, expect, it } from "vitest";
import { listText, onOneLine, pickStatus, pickedAssetIds } from "./pickList";

it("puts a pasted column on one line", () => {
  expect(onOneLine(" 1723\n1746\r\n\t1754 \n")).toBe("1723, 1746, 1754");
  expect(onOneLine("snow  at night")).toBe("snow  at night");
});

// Read back by the sidecar: tests/test_search_names.py.
it("writes names so that they are read as the ones they are", () => {
  expect(listText(["1723", "B0016108.JPG", "2025年猫.jpg", "IMG 1234 5678.jpg", "IMG_1234-5678", "cat"]))
    .toBe('1723, B0016108.JPG, "2025年猫.jpg", "IMG 1234 5678.jpg", "IMG_1234-5678", "cat"');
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
});
