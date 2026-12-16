import { expect, it } from "vitest";
import { parseBounds, parseRatio, sizeUnit, UNITS } from "./sizeFilters";

it("stores open or inclusive bounds and rejects invalid pixel ranges", () => {
  expect(parseBounds({ width_min: "", height_max: "1200" })).toEqual({ height_max: 1200 });
  expect(parseBounds({ width_min: "200", width_max: "200" })).toEqual({ width_min: 200, width_max: 200 });
  expect(parseBounds({ height_min: "200", height_max: "199" })).toBeNull();
  for (const v of ["0", "-1", "0.5", "bad", "1e9", "9007199254740992"]) {
    expect(parseBounds({ width_min: v })).toBeNull();
  }
});

it("keeps bytes exact across reopening, including a zero limit", () => {
  expect(parseBounds({ file_size_max: "1.5" }, "MB")).toEqual({ file_size_max: 1572864 });
  expect(parseBounds({ file_size_max: "1.5" }, "B")).toBeNull();
  expect(sizeUnit({ file_size_min: 1536, file_size_max: UNITS.GB })).toBe("KB");
  expect(sizeUnit({ file_size_min: 1025, file_size_max: UNITS.GB })).toBe("B");
  for (const bytes of [0, 1, 1025, 1536, 1572864, 123456789, 3 * UNITS.GB]) {
    const unit = sizeUnit({ file_size_max: bytes });
    expect(parseBounds({ file_size_max: String(bytes / UNITS[unit]) }, unit)).toEqual({ file_size_max: bytes });
  }
});

it("keeps width and height in order and accepts the Chinese colon", () => {
  expect(parseRatio(" 9：16 ")).toBe("9:16");
  expect(parseRatio("239 : 100")).toBe("239:100");
  for (const text of ["2:0", "0:1", "1.5:1", "16/9", "2:3:4", "1234567:1"]) expect(parseRatio(text)).toBeNull();
});
