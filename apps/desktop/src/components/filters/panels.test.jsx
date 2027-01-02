// What the sliders in the filters' panels make of the conditions there are.
import { beforeEach, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import ColorPopover from "./ColorPopover";
import RangePopover from "./RangePopover";
import useFilterDraft from "./useFilterDraft";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./useFilterDraft", () => ({ default: vi.fn() }));

const hold = vi.fn();
const settle = vi.fn();
const write = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useFilterDraft.mockImplementation(({ filters }) => ({ shown: filters, hold, settle, write }));
});
// What the slider `label` holds once it is at `value`: made of the filters as they are by then.
function move(Panel, props, label, value, filters = props.filters) {
  const slider = elementsOf(hookHost(Panel, props).tree).find((element) => element.props.label === label && element.props.onCommit);
  slider.props.onChange(value);
  expect(slider.props.onCommit).toBe(settle);
  return hold.mock.lastCall[0](filters);
}

it("one end of a range leaves the other, and stops at it", () => {
  const range = { label: "ISO", bounds: { min: 100, max: 1300 }, step: 50, minKey: "iso_min", maxKey: "iso_max", filters: { iso_min: 200, iso_max: 600 } };
  expect(move(RangePopover, range, "filter.min", 400)).toStrictEqual({ iso_min: 400, iso_max: 600 });
  expect(move(RangePopover, range, "filter.min", 900)).toStrictEqual({ iso_min: 600, iso_max: 600 });
  expect(move(RangePopover, range, "filter.min", 100)).toStrictEqual({ iso_min: undefined, iso_max: 600 });
  expect(move(RangePopover, range, "filter.max", 500)).toStrictEqual({ iso_min: 200, iso_max: 500 });
  expect(move(RangePopover, range, "filter.max", 150)).toStrictEqual({ iso_min: 200, iso_max: 200 });
  expect(move(RangePopover, range, "filter.max", 1300)).toStrictEqual({ iso_min: 200, iso_max: undefined });
  expect(move(RangePopover, range, "filter.max", 500, {})).toStrictEqual({ iso_min: undefined, iso_max: 500 });
  expect(move(RangePopover, range, "filter.max", 250, { iso_min: 300 })).toStrictEqual({ iso_min: 300, iso_max: 300 });
  expect(move(RangePopover, range, "filter.min", 700, {})).toStrictEqual({ iso_min: 700, iso_max: undefined });
  expect(move(RangePopover, range, "filter.min", 700, { iso_max: 500 })).toStrictEqual({ iso_min: 500, iso_max: 500 });
});

it("Reset takes both ends of a range as it is shown, and nothing else", () => {
  const filters = { rating_min: 3, iso_min: 200, iso_max: 600 };
  useFilterDraft.mockImplementation(() => ({ shown: filters, hold, settle, write }));
  const range = { label: "ISO", bounds: { min: 100, max: 1300 }, step: 50, minKey: "iso_min", maxKey: "iso_max", filters: {} };
  elementsOf(hookHost(RangePopover, range).tree).find((element) => element.props.children === "filter.reset").props.onClick();
  expect(write.mock.lastCall).toStrictEqual([{ rating_min: 3 }]);
});

it("the share of a colour keeps the colours and their tolerance, written as picking one writes them", () => {
  const share = (filters, percent, latest) => move(ColorPopover, { filters }, "filter.colorShare", percent, latest);
  expect(share({ color: ["E53935", "#1e88e5"], color_tolerance: "strict" }, 40))
    .toStrictEqual({ color: ["#e53935", "#1e88e5"], color_tolerance: "strict", color_share_min: 0.4 });
  expect(share({ color: ["E53935"], color_tolerance: "normal", color_share_min: 0.4 }, 0))
    .toStrictEqual({ color: "#e53935", color_tolerance: undefined, color_share_min: undefined });
  expect(share({ color: "#e53935", color_tolerance: "strict" }, 40, { color: "#1e88e5", color_tolerance: "loose", color_share_min: 0.1 }))
    .toStrictEqual({ color: "#1e88e5", color_tolerance: "loose", color_share_min: 0.4 });
});

it("another colour or tolerance leaves the share as it is shown and the other filters, and no colour takes the share along", () => {
  const filters = { rating_min: 3, color: "#e53935", color_share_min: 0.4 };
  useFilterDraft.mockImplementation(() => ({ shown: filters, hold, settle, write }));
  const press = (key) => {
    const { tree } = hookHost(ColorPopover, { filters: { ...filters, color_share_min: 0.1 } }); // it has been moved on since
    elementsOf(tree).find((element) => element.key === key).props.onClick();
    return write.mock.lastCall[0];
  };
  expect(press("loose")).toStrictEqual({ ...filters, color_tolerance: "loose" });
  expect(press("#1e88e5")).toStrictEqual({ ...filters, color: ["#e53935", "#1e88e5"] });
  expect(press("#e53935")).toStrictEqual({ rating_min: 3 });
});
