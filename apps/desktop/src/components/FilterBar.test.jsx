// What the filter bar tells the sliders in its panels (filters/useFilterDraft.js).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installBridge } from "../api/client";
import FilterBar from "./FilterBar";
import useFilterDraft from "./filters/useFilterDraft";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./filters/useFilterDraft", () => ({ default: vi.fn(({ filters }) => ({ shown: filters })) }));

// The chip of a facet that filters is on the bar: alone, where none is there by default.
const onChange = vi.fn();
const told = (props) => {
  renderToStaticMarkup(<FilterBar facetValues={{}} onChange={onChange} visit={7} {...props} />);
  return useFilterDraft.mock.calls.map(([all]) => all);
};
const FACETS = [
  [{ color: "#e53935" }, ["color", "color_tolerance", "color_share_min"]],
  [{ iso_min: 200 }, ["iso_min", "iso_max"]],
  [{ aperture_min: 2 }, ["aperture_min", "aperture_max"]],
  [{ focal_min: 35 }, ["focal_min", "focal_max"]],
];
beforeEach(() => {
  installBridge({});
  useFilterDraft.mockClear();
});
afterEach(() => installBridge(null));

it.each(FACETS)("tells that of %o where the gallery is, and whether its options are in", (filters, keys) => {
  expect(told({ filters, facetsReady: true })).toStrictEqual([{ filters, onChange, keys, visit: 7, isAnswered: true }]);
  useFilterDraft.mockClear();
  expect(told({ filters, facetsReady: false })).toStrictEqual([{ filters, onChange, keys, visit: 7, isAnswered: false }]);
});

it.each(FACETS)("has no place to tell that of %o in a condition group", (filters, keys) => {
  expect(told({ filters, embedded: true })).toStrictEqual([{ filters, onChange, keys, visit: undefined, isAnswered: true }]);
});
