// The page the insert bar's Sticker opens: handwriting first, then the library; each greyed in
// its place, in the platform's words, where this version lacks it.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../src/testing/hookHost";
import ToolRow from "../../../src/components/editor/inspect/ToolRow";
import StickerLibrary from "./StickerLibrary";
import StickersPage from "./StickersPage";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../src/api", () => ({ default: {} }));

const parts = (props) => elementsOf(hookHost(StickersPage, { onHandwriting() {}, onPick() {}, onBack() {}, ...props }).tree)
  .filter((el) => el.type === ToolRow || el.type === StickerLibrary);
const button = (row) => hookHost(ToolRow, row.props).tree.props;

describe("the stickers page", () => {
  it("has handwriting, asked for with the button pressed, and under it the library, whose stickers are picked", () => {
    const [onHandwriting, onPick, onBack] = [vi.fn(), vi.fn(), vi.fn()];
    const [row, library, ...more] = parts({ onHandwriting, onPick, onBack });
    expect(more).toEqual([]);
    expect([row.type, library.type]).toEqual([ToolRow, StickerLibrary]);
    expect(button(row)).toMatchObject({ "data-testid": "sticker-handwriting", "aria-disabled": undefined });
    button(row).onClick({ currentTarget: "the row" });
    expect(onHandwriting.mock.calls).toEqual([["the row"]]);
    expect(library.props).toEqual({ onPick, onEscape: onBack });
  });

  it("keeps handwriting where there is no library: that is a row, greyed, saying what it takes, and is not read", () => {
    const [handwriting, library, ...more] = parts({ libraryHint: "macOS 14" });
    expect(more).toEqual([]);
    expect(handwriting.props.locked).toBe(false);
    expect(library.type).toBe(ToolRow);
    expect(library.props).toMatchObject({ label: "library", value: "editor:image.unavailable", locked: true, hint: "macOS 14" });
    expect(button(library)).toMatchObject({ title: "macOS 14", "aria-disabled": true });
  });

  it("keeps the library where there is no handwriting: a press on its row opens nothing", () => {
    const onHandwriting = vi.fn();
    const [row, library] = parts({ handwritingHint: "the desktop app", onHandwriting });
    expect(button(row)).toMatchObject({ title: "the desktop app", "aria-disabled": true, "data-testid": undefined });
    button(row).onClick({ currentTarget: "the row" });
    expect(onHandwriting).not.toHaveBeenCalled();
    expect(library.type).toBe(StickerLibrary);
  });
});
