// Split's panel: the ratio of the panels, any two numbers too, its foot, and the folder the
// panels go to, in one line of a narrow card.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import AspectChoice, { RatioInputs } from "../../AspectChoice";
import { CUSTOM_SLICE_ASPECT } from "../../../../shared/editDocument.mjs";
import FooterButton from "./FooterButton";
import SplitPanel from "./SplitPanel";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("../../../api", () => ({ default: { can: () => true } }));
vi.mock("../../../shortcuts/store", () => ({ useShortcuts: () => {}, shortcutLabel: () => null }));

const panel = (props) => hookHost(SplitPanel, { t: (key) => key, customAspect: { width: 3, height: 4 }, count: 3, outputDir: null, ...props }).tree;

describe("the ratio of the panels", () => {
  it("is one of the upright ratios, or any two numbers under them, one of the two lit", () => {
    const onCommitAspect = vi.fn();
    const of = (props, type) => elementsOf(panel({ onCommitAspect, ...props })).find((el) => el.type === type).props;
    const chips = of({ aspectKey: "4:5" }, AspectChoice);
    expect(chips.options.map(({ key }) => key)).toEqual(["1:1", "4:5", "3:4", "2:3", "9:16"]);
    expect(chips.value).toBe("4:5");
    expect(of({ aspectKey: "4:5" }, RatioInputs)).toMatchObject({ value: null, isOn: false });
    const own = { aspectKey: CUSTOM_SLICE_ASPECT, customAspect: { width: 7, height: 3 } };
    expect(of(own, RatioInputs)).toMatchObject({ value: { width: 7, height: 3 }, isOn: true });
    expect(of(own, AspectChoice).options.some(({ key }) => key === of(own, AspectChoice).value)).toBe(false);
    chips.onPick("1:1");
    of({ aspectKey: "4:5" }, RatioInputs).onCommit({ width: 6, height: 8 });
    expect(onCommitAspect.mock.calls).toEqual([["1:1"], [CUSTOM_SLICE_ASPECT, { width: 6, height: 8 }]]);
  });
});

describe("the foot of Split", () => {
  const foot = (props) => Object.fromEntries(elementsOf(panel({ canExport: true, onResetRegion() {}, ...props }))
    .filter((el) => el.type === FooterButton).map((el) => [el.props.testId, el.props]));

  it("has Reset, Done and Export, and Done is given its button", () => {
    const [onDone, onExport] = [vi.fn(), vi.fn()];
    const buttons = foot({ onDone, onExport });
    expect(Object.keys(buttons)).toEqual(["split-reset", "split-done", "split-export"]);
    buttons["split-done"].onClick({ currentTarget: "button" });
    expect([onDone.mock.calls, onExport.mock.calls]).toEqual([[["button"]], []]);
    buttons["split-export"].onClick();
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("can be done with while nothing can be exported", () => {
    const buttons = foot({ canExport: false });
    expect([buttons["split-export"].disabled, !!buttons["split-done"].disabled]).toEqual([true, false]);
  });
});

function folderLine(outputDir) {
  const tree = panel({ outputDir });
  const line = elementsOf(tree).find((el) => el.props["data-testid"] === "split-output-dir");
  const [head, end] = elementsOf(line.props.children);
  return { line: line.props, head: head.props, end: end.props };
}

describe("the folder of the panels", () => {
  it("of a long path keeps the end, the folder's name, and cuts what is before it to the room", () => {
    const path = "/Users/someone/Pictures/A Long Trip/2026-12 New York/Panels for blog";
    const { line, head, end } = folderLine(path);
    expect(head.children + end.children).toBe(path);
    expect(end.children).toBe("/Panels for blog");
    // The line is clipped at its own edge; in it only the head gives way.
    expect(line.className).toMatch(/\bmin-w-0\b.*\boverflow-hidden\b.*\bwhitespace-pre\b/);
    expect(head.className).toMatch(/\bmin-w-0\b.*\boverflow-hidden\b.*\btext-ellipsis\b/);
    expect(end.className).toBe("flex-none");
    expect([line.title, line["data-path"]]).toEqual([path, path]);
  });

  it("cuts it between two characters, never within one", () => {
    // Of two code units; and as macOS may write an accent, a letter and its mark.
    for (const [path, name] of [["/Users/me/Trips \u{1F5FD} New York 2026!", "\u{1F5FD} New York 2026!"], ["/Users/me/Cafe\u0301 New York 2026!", "e\u0301 New York 2026!"]]) {
      const { head, end } = folderLine(path);
      expect([head.children + end.children, end.children]).toEqual([path, name]);
    }
  });

  it("shows a short one whole, and a dash for none", () => {
    expect(folderLine("/tmp/out")).toMatchObject({ head: { children: "" }, end: { children: "/tmp/out" } });
    expect(folderLine(null)).toMatchObject({ line: { "data-path": "" }, head: { children: "" }, end: { children: "–" } });
  });
});
