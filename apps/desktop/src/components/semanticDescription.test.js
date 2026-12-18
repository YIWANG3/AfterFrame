import { describe, expect, it } from "vitest";
import { parseDescription } from "../../shared/semanticDescription.mjs";

const now = new Date(2026, 0, 1);
const parse = (text, facets) => parseDescription(text, facets, now);

describe("offline description filters", () => {
  it("leaves only the visual description in either language", () => {
    for (const [input, scene] of [
      ["找出去年在瑞士用哈苏拍的、评分四星以上的雪山日落照片", "雪山日落"],
      ["Find photos of sunset in Switzerland last year shot on a Hasselblad rated at least four stars", "sunset"],
    ]) {
      expect(parse(input)).toMatchObject({ scene, make: "Hasselblad", filters: {
        date_from: "2025-01-01", date_to: "2025-12-31", rating_min: 4, country: "CH",
      } });
      expect(parse(input).filters).not.toHaveProperty("rating_max");
    }
  });
  it("uses calendar boundaries, including leap days and January rollover", () => {
    expect(parse("2024年2月的照片").filters.date_to).toBe("2024-02-29");
    expect(parse("last month").filters.date_from).toBe("2025-12-01");
    expect(parse("昨天").filters.date_from).toBe("2025-12-31");
    expect(parse("this month").filters.date_to).toBe("2026-01-31");
    expect(parse("2025-13")).toBeNull();
    expect(parse("2024-02-29").filters.date_from).toBe("2024-02-29");
    expect(parse("2024年3月15日的夜空").filters.date_to).toBe("2024-03-15");
    expect(parse("2025-02-29")).toBeNull();
  });
  it("takes the longest matching camera and localized city values from gallery facets", () => {
    expect(parse("在巴黎用X2D 100C拍的RAW照片", {
      cameras: [{ value: "X2D" }, { value: "X2D 100C" }],
      cities: [{ value: "Paris", label_zh: "巴黎" }],
    })).toMatchObject({ scene: "", filters: { city: "Paris", camera: "X2D 100C", asset_type: "raw" } });
    expect(parse("Paris cafe in Paris", { cities: [{ value: "Paris" }] }).scene).toBe("Paris cafe");
    expect(parse("Photos with a 50mm lens", { lenses: [{ value: "50mm lens" }] }).filters.lens).toBe("50mm lens");
  });
  it("keeps exact and upper bounds distinct", () => {
    expect(parse("四星照片").filters).toEqual({ rating_min: 4, rating_max: 4 });
    expect(parse("rated at most 3 stars").filters).toEqual({ rating_max: 3 });
    expect(parse("3 stars or higher").filters).toEqual({ rating_min: 3 });
  });
  it("leaves ordinary scenes and unsupported negatives alone", () => {
    for (const scene of ["雪山上的日落", "富士山", "五星级酒店", "blue sky in the US", "a drawing in ink",
      "15 stars", "without a Canon", "不在瑞士拍摄的猫", "raw fish", "raw wood", "Cyberpunk 2077", "1984 book", "room 2024",
      "girl with an apple", "用苹果做的派", "五星红旗", "三星堆", "三星手机"]) expect(parse(scene)).toBeNull();
  });
});
