// What the filter bar tells the sliders in its panels (filters/useFilterDraft.js).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installBridge } from "../api/client";
import FilterBar from "./FilterBar";
import useFilterDraft from "./filters/useFilterDraft";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./filters/useFilterDraft", () => ({ default: vi.fn(({ filters }) => ({ shown: filters })) }));
// Every panel open.
vi.mock("./filters/Popover", async (original) => ({
  ...(await original()),
  default: ({ children }) => (typeof children === "function" ? children(() => {}) : children),
}));

// The chip of a facet that filters is on the bar: alone, where none is there by default.
// What its sliders were told, and the ends and the value of each.
const onChange = vi.fn();
const facetValues = { iso: { min: 100, max: 1300 }, aperture: { min: 1.4, max: 16 }, focal: { min: 24, max: 200 } };
const told = (props) => {
  useFilterDraft.mockClear();
  const drawn = renderToStaticMarkup(<FilterBar facetValues={facetValues} onChange={onChange} visit={7} {...props} />);
  const sliders = (drawn.match(/<input[^>]*type="range"[^>]*>/g) ?? [])
    .map((input) => ["min", "max", "value"].map((name) => Number(input.match(new RegExp(` ${name}="([^"]*)"`))[1])));
  const all = useFilterDraft.mock.calls.map(([one]) => one);
  expect(all).toHaveLength(1);
  expect(all[0].filters).toBe(props.filters);
  expect(all[0].onChange).toBe(onChange);
  const { filters, onChange: _, ...rest } = all[0];
  return { ...rest, sliders };
};
const FACETS = [
  [{ color: "#e53935", color_share_min: 0.3 }, ["color", "color_tolerance", "color_share_min"], [[0, 90, 30]]],
  [{ iso_min: 200, iso_max: 600 }, ["iso_min", "iso_max"], [[100, 1300, 200], [100, 1300, 600]]],
  [{ aperture_min: 2, aperture_max: 5.6 }, ["aperture_min", "aperture_max"], [[1.4, 16, 2], [1.4, 16, 5.6]]],
  [{ focal_min: 35, focal_max: 85 }, ["focal_min", "focal_max"], [[24, 200, 35], [24, 200, 85]]],
];
beforeEach(() => installBridge({}));
afterEach(() => installBridge(null));

it.each(FACETS)("tells that of %o where the gallery is, and whether its options are in", (filters, keys, sliders) => {
  expect(told({ filters, facetsReady: true })).toStrictEqual({ keys, visit: 7, isAnswered: true, sliders });
  expect(told({ filters, facetsReady: false })).toStrictEqual({ keys, visit: 7, isAnswered: false, sliders });
});

it.each(FACETS)("has no place to tell that of %o in a condition group", (filters, keys, sliders) => {
  expect(told({ filters, embedded: true })).toStrictEqual({ keys, visit: undefined, isAnswered: true, sliders });
});
