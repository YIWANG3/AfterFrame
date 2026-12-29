import { describe, expect, it } from "vitest";
import { parseDescription } from "../../shared/semanticDescription.mjs";
import { conditionsOf } from "./searchConditions";

const names = { cameras: [
  { value: "X2D 100C", make: "Hasselblad" }, { value: "L1D-20c", make: "Hasselblad AB" },
  { value: "Canon EOS R5m2", make: "" }, { value: "ILCE-7RM5", make: "SONY" },
] };
const now = new Date(2026, 0, 1);
const read = (text, current) => conditionsOf(parseDescription(text, names, now), names, current);

describe("the conditions of a description", () => {
  it("turns a make into its cameras, by the make or by the model's name", () => {
    expect(read("用哈苏拍的雪山").camera).toEqual(["X2D 100C", "L1D-20c"]);
    expect(read("用索尼拍的雪山").camera).toBe("ILCE-7RM5");
    expect(read("用佳能拍的雪山").camera).toBe("Canon EOS R5m2");
  });

  it("finds nothing for a make the library doesn't have, instead of everything", () => {
    expect(read("用徕卡拍的雪山").camera).toBe("Leica");
  });

  it("adds to the filters there are and replaces the ones it names again", () => {
    expect(read("去年四星以上的雪山", { tag: "urban", rating_min: 2 }))
      .toEqual({ tag: "urban", rating_min: 4, date_from: "2025-01-01", date_to: "2025-12-31" });
  });

  it("counts a merged RAW+JPG pair as RAW, without touching groups the user made", () => {
    expect(read("RAW格式的雪山").any_of).toEqual([{ asset_type: "raw" }, { has_raw: "with" }]);
    const groups = [{ tag: "urban" }, { rating_min: 4 }];
    expect(read("RAW格式的雪山", { any_of: groups })).toEqual({ any_of: groups, asset_type: "raw" });
  });
});
