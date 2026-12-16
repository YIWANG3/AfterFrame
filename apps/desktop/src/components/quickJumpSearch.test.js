import { expect, it, vi } from "vitest";
import { pinyin } from "pinyin-pro";
import { collectionRows, quickJumpSearch } from "./quickJumpSearch";

it("matches full pinyin, initials, mixed scripts and paths while preserving exact spellings", () => {
  const rows = [
    { name: "个人作品集" }, { name: "个人作品", path: "旅行 / 北京" }, { name: "GRZP" },
    { name: "RAW 重庆 2026" }, { name: "远山", aliases: ["摄影", "Mountain"] },
  ];
  const index = quickJumpSearch(rows, pinyin);
  expect(index("grzp")).toEqual([rows[2], rows[1], rows[0]]);
  expect(index("Ge Ren Zuo Pin")).toEqual([rows[1], rows[0]]);
  expect(index("ge'ren'zuo'pin")).toEqual([rows[1], rows[0]]);
  expect(index("gr’zp")).toEqual([rows[1], rows[0]]);
  expect(index("'")).toEqual([]);
  expect(index("个人作品")).toEqual([rows[1], rows[0]]);
  expect(index("RAWcq2026")).toEqual([rows[3]]);
  expect(index("chongqing")).toEqual([rows[3]]);
  expect(index("lvxing")).toEqual([rows[1]]);
  expect(index("sy")).toEqual([rows[4]]);
  expect(index("mountain")).toEqual([rows[4]]);
  expect(index("")).toEqual(rows);
  expect(index("friend")).toEqual([]);
});

it("does not retransliterate on each key or require a dictionary for direct matches", () => {
  const convert = vi.fn(pinyin);
  const rows = [{ name: "个人作品" }, { name: "旅行相册" }, { name: "2015" }];
  const search = quickJumpSearch(rows, convert);
  expect(convert).not.toHaveBeenCalled();
  for (const query of ["g", "ge", "ger"]) search(query);
  expect(convert).toHaveBeenCalledTimes(2);
  expect(quickJumpSearch(rows)("个人")).toEqual([rows[0]]);
});

it("keeps namesakes distinct, tolerates a cycle and leaves unreadable smart collections out", () => {
  const manual = (collection_id, name, parent_collection_id) => ({ collection_id, name, parent_collection_id, kind: "manual" });
  const rows = collectionRows([
    manual("a", "North", "b"), manual("b", "South", "a"), manual("c", "Trip", "a"), manual("d", "Trip", "lost"),
    { kind: "smart", name: "Trip", rules: null },
  ]);
  expect(quickJumpSearch(rows)("trip").map((row) => row.path)).toEqual(["South / North", ""]);
});
