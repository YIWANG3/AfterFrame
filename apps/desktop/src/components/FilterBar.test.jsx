// What the filter bar tells the sliders in its panels (filters/useFilterDraft.js).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installBridge } from "../api/client";
import FilterBar from "./FilterBar";
import useFilterDraft from "./filters/useFilterDraft";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./filters/useFilterDraft", () => ({ default: vi.fn(({ filters }) => ({ shown: filters })) }));

const filters = { color: "#e53935", iso_min: 200, aperture_min: 2, focal_min: 35 };
const told = (props) => {
  renderToStaticMarkup(<FilterBar facetValues={{}} filters={filters} onChange={() => {}} visit={7} {...props} />);
  return Object.fromEntries(useFilterDraft.mock.calls.map(([{ keys, visit, isAnswered }]) => [keys[0], [visit, isAnswered]]));
};
beforeEach(() => {
  installBridge({});
  useFilterDraft.mockClear();
});
afterEach(() => installBridge(null));

it.each([true, false])("tells each where the gallery is, and whether its options are in: %s", (facetsReady) => {
  const all = [7, facetsReady];
  expect(told({ facetsReady })).toEqual({ color: all, iso_min: all, aperture_min: all, focal_min: all });
});

it("has no place to tell in a condition group", () => {
  const all = [undefined, true];
  expect(told({ embedded: true })).toEqual({ color: all, iso_min: all, aperture_min: all, focal_min: all });
});
