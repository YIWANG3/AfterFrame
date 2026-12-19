import { describe, expect, it } from "vitest";
import { parseDescription } from "../../shared/semanticDescription.mjs";

const now = new Date(2026, 0, 1);
const parse = (text, facets) => parseDescription(text, facets, now);

describe("offline description filters", () => {
  it("keeps a conversational filter-only request out of the visual encoder", () => {
    expect(parse("Could you please show me all my photos from 2025?").scene).toBe("");
    expect(parse("Could you please show me all my pictures of a lake from 2025?").scene).toBe("a lake");
    expect(parse("帮我找出租车的照片 2025年").scene).toBe("出租车");
  });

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

describe("ambiguous descriptions", () => {
  it("keeps the original text for exclusions and unsupported comparisons", () => {
    for (const text of [
      "非RAW照片", "non-RAW photos", "no RAW photos", "photos in 2025 excluding RAW",
      "photos that weren't taken in 2025", "非2025年拍的照片", "没在瑞士拍的雪山", "没用哈苏拍的雪山", "不到4星的照片",
      "海上月亮", "天上月亮", "湖上月光", "水上月影", "2024年到2025年的雪山", "from 2024 to 2025 sunset",
      "2024年之前拍的", "2024年以后拍的", "before 2024-05-01", "至少3星以下", "at least 3 stars or lower",
      "3-5 stars", "3 to 5 stars", "3到5星", "夜空中一颗星", "two stars in the night sky", "five star resort",
      "五星餐厅", "三星门店", "对着苹果拍的静物", "吃苹果拍的自拍", "在联合国拍的", "在日本料理店拍的拉面",
    ]) expect(parse(text), text).toBeNull();
  });
  it("takes full dates and skips earlier numbers and unrelated RAW text", () => {
    expect(parse("去年3月的樱花")).toMatchObject({ scene: "樱花", filters: { date_to: "2025-03-31" } });
    expect(parse("2024年3月15号的日落")).toMatchObject({ scene: "日落", filters: { date_to: "2024-03-15" } });
    expect(parse("2024年 3月").filters.date_to).toBe("2024-03-31");
    expect(parse("ISO 2000 去年拍的日落").scene).toBe("ISO 2000 日落");
    expect(parse("room 2024 in 2025").scene).toBe("room 2024");
    expect(parse("raw fish RAW photo").scene).toBe("raw fish");
    expect(parse("raw格式的雪山").scene).toBe("雪山");
    for (const text of ["raw原片", "raw files", "2025年的raw格式", "Photos taken on 2024-03-15",
      "in 2025 and rated 5 stars", "Photos from 2025 with 5 stars", "找出2025年的5星照片！", "in 2025 (5 stars)"]) {
      expect(parse(text)?.scene, text).toBe("");
    }
    for (const subject of ["街拍", "航拍雪山", "自拍", "海浪拍打礁石", "espresso shot", "shot glass"]) {
      expect(parse("去年" + subject)?.scene, subject).toBe(subject);
    }
  });
  it("uses inclusive and exclusive rating bounds", () => {
    for (const text of ["4 stars or more", "4 stars and up", "more than 3 stars", "高于3星", "超过3星", "不低于4星"]) {
      expect(parse(text)?.filters, text).toEqual({ rating_min: 4 });
    }
    for (const text of ["低于4星", "3 stars or less", "under 4 stars", "不超过3星"]) {
      expect(parse(text)?.filters, text).toEqual({ rating_max: 3 });
    }
  });
  it("looks past subjects for a camera and consumes the exact model", () => {
    for (const [text, make, scene] of [
      ["富士山用哈苏拍的日落", "Hasselblad", "富士山 日落"],
      ["girl with an apple shot on a Canon", "Canon", "girl with an apple"],
      ["Canon logo shot on a Nikon", "Nikon", "Canon logo"],
      ["用苹果手机拍的猫", "Apple", "猫"], ["Photos shot on an Apple", "Apple", ""],
      ["taken with Apple", "Apple", ""], ["用哈苏相机拍的", "Hasselblad", ""],
    ]) expect(parse(text), text).toMatchObject({ make, scene });
    for (const text of ["用哈苏 X2D 100C 拍的", "shot on a Hasselblad X2D 100C"]) {
      expect(parse(text, { cameras: [{ value: "X2D 100C" }] })).toMatchObject({
        scene: "", make: "Hasselblad", filters: { camera: "X2D 100C" },
      });
    }
  });
  it("uses complete territory names and a city next to a country", () => {
    for (const [place, country] of [["中国香港", "HK"], ["中国澳门", "MO"], ["中国台湾", "TW"], ["香港", "HK"]]) {
      expect(parse("在" + place + "拍的夜景")).toMatchObject({ scene: "夜景", filters: { country } });
    }
    const facets = { cities: [{ value: "Tokyo", label_zh: "东京都" }, { value: "Paris", label_zh: "巴黎" }] };
    expect(parse("在日本东京拍的樱花", facets)).toMatchObject({ scene: "樱花", filters: { country: "JP", city: "Tokyo" } });
    for (const text of ["在法国巴黎拍的", "in Paris, France"]) {
      expect(parse(text, facets)).toMatchObject({ scene: "", filters: { country: "FR", city: "Paris" } });
    }
  });
});
