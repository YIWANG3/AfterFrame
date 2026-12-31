// What the section says of the last run: the day it ran, on the reader's own calendar.

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCachedAnnotation } from "./annotation/annotationStore";
import AnnotationsSection from "./AnnotationsSection";

vi.mock("../api", () => ({ default: { capabilities: {}, can: () => true } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => [key, ...Object.values(values ?? {})].join("|") }) }));

afterEach(() => vi.unstubAllEnvs());

const shown = (annotation) => {
  setCachedAnnotation("a", { model: "M", ...annotation });
  return renderToStaticMarkup(<AnnotationsSection assetId="a" imagePath="/a.jpg" />);
};

describe("the day of the last run", () => {
  const day = (zone, updated_at) => {
    vi.stubEnv("TZ", zone);
    return /analyzedWith\|M\|([^<]*)/.exec(shown({ updated_at }))[1];
  };
  const on = (year, month, date) => new Date(year, month - 1, date).toLocaleDateString();

  it("reads the catalog's zoneless stamp as UTC", () => {
    // Five in the afternoon of the 30th in California; 7:59 in the morning of the 31st in Shanghai.
    expect(day("America/Los_Angeles", "2026-12-31 01:00:00")).toBe(on(2026, 12, 30));
    expect(day("Asia/Shanghai", "2026-12-30 23:59:59")).toBe(on(2026, 12, 31));
  });

  it("keeps the zone a stamp has", () => {
    expect(day("America/Los_Angeles", "2026-12-31T01:00:00.123456+00:00")).toBe(on(2026, 12, 30));
    expect(day("Asia/Shanghai", "2026-12-31T01:00:00.123456+00:00")).toBe(on(2026, 12, 31));
  });

  it("is left out when there is none", () => {
    expect(day("UTC", null)).toBe("");
  });
});

it("shows where the file's own GPS puts the photo", () => {
  expect(shown({ location: { source: "exif", latitude: 37.77493, longitude: -122.41942 } })).toContain(">37.7749, -122.4194</div>");
});
