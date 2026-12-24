// Split's panel: the folder the panels go to, in one line of a narrow card.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import SplitPanel from "./SplitPanel";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("../../../api", () => ({ default: { can: () => true } }));
vi.mock("../../../shortcuts/store", () => ({ useShortcuts: () => {}, shortcutLabel: () => null }));

function folderLine(outputDir) {
  const { tree } = hookHost(SplitPanel, { t: (key) => key, customAspect: { width: 3, height: 4 }, count: 3, outputDir });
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
