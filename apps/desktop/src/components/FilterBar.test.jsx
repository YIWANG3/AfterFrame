// What the filter bar tells the sliders in its panels (filters/useFilterDraft.js).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installBridge } from "../api/client";
import FilterBar from "./FilterBar";
import useFilterDraft from "./filters/useFilterDraft";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./filters/useFilterDraft", () => ({ default: vi.fn(({ filters }) => ({ shown: filters })) }));

const filters = { color: "#e53935", iso_min: 200, aperture_min: 2, focal_min: 35 };
const each = (told) => ({ "color,color_tolerance,color_share_min": told, "iso_min,iso_max": told, "aperture_min,aperture_max": told, "focal_min,focal_max": told });
const told = (props) => {
  renderToStaticMarkup(<FilterBar facetValues={{}} filters={filters} onChange={() => {}} visit={7} {...props} />);
  return Object.fromEntries(useFilterDraft.mock.calls.map(([{ keys, visit, isAnswered }]) => [keys.join(), [visit, isAnswered]]));
};
beforeEach(() => {
  installBridge({});
  useFilterDraft.mockClear();
});
afterEach(() => installBridge(null));

it.each([true, false])("tells each where the gallery is, and whether its options are in: %s", (facetsReady) => {
  expect(told({ facetsReady })).toEqual(each([7, facetsReady]));
});

it("has no place to tell in a condition group", () => {
  expect(told({ embedded: true })).toEqual(each([undefined, true]));
});
