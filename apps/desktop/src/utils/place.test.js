import { describe, expect, it } from "vitest";
import { compassLabel, coordinatesLabel, placeLabel } from "./place";

const place = (extra) => ({ latitude: 37.8199, longitude: -122.4786, name_en: null, name_zh: null, city_en: null, city_zh: null, country_en: null, country_zh: null, country_code: null, ...extra });

describe("a point", () => {
  it("is signed numbers, or a compass's letters; none without both numbers", () => {
    const points = [[37.77493, -122.41942], [-33.86882, 151.20929], [0, 0]];
    expect(points.map(([latitude, longitude]) => coordinatesLabel({ latitude, longitude }))).toEqual(["37.7749, -122.4194", "-33.8688, 151.2093", "0.0000, 0.0000"]);
    expect(points.map((point) => compassLabel(...point))).toEqual(["37.7749° N, 122.4194° W", "33.8688° S, 151.2093° E", "0.0000° N, 0.0000° E"]);
    expect([compassLabel(40.7, null), compassLabel(null, 1), compassLabel(undefined, undefined)]).toEqual([null, null, null]);
  });
});

describe("placeLabel", () => {
  const bridge = place({ name_en: "Golden Gate Bridge", name_zh: "金门大桥", city_en: "San Francisco", city_zh: "旧金山", country_en: "United States of America", country_zh: "美利坚合众国", country_code: "US" });

  it("names a sight, its city and its country in the interface's language", () => {
    expect(placeLabel(bridge, "zh-CN")).toEqual({ name: "金门大桥", context: ["旧金山", "美国"], near: null });
    expect(placeLabel(bridge, "en")).toEqual({ name: "Golden Gate Bridge", context: ["San Francisco", "United States"], near: null });
  });

  it("says nothing twice, and words a region as the country filter does", () => {
    const names = (en, zh) => ({ name_en: en, name_zh: zh, country_en: en, country_zh: zh });
    expect(placeLabel(place({ ...names("Singapore", "新加坡"), country_code: "SG" }), "zh-CN").context).toEqual([]);
    expect(placeLabel(place({ ...names("Hong Kong", "香港"), country_code: "HK" }), "zh-CN").context).toEqual(["中国香港"]);
  });

  it("shows bare coordinates as they are", () => {
    expect(placeLabel(place({ country_code: "US" }), "en")).toEqual({ name: "37.8199, -122.4786", context: ["United States"], near: null });
  });

  it("tells cities of one name apart, and falls back to the gazetteer's country", () => {
    const city = place({ name_en: "Springfield", near_en: "Boston", country_en: "Somewhere" });
    expect(placeLabel(city, "en")).toEqual({ name: "Springfield", context: ["Somewhere"], near: "Boston" });
  });
});
