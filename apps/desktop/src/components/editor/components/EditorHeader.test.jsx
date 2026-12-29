import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../../shortcuts/store", () => ({
  useShortcuts: () => {}, shortcutLabel: (id) => ({ "editor.save": "⌘S", "editor.saveAs": "⇧⌘S", "app.export": "⇧⌘E" })[id],
}));

import { elementsOf } from "../../../testing/hookHost";
import VersionsSection from "../inspect/VersionsSection";
import EditorHeader from "./EditorHeader";
import { ExportMenu } from "./ExportSize";
import HeaderPopover from "./HeaderPopover";

const editable = { saving: null, ready: true, offersOverwrite: true, canOverwrite: true, hasChanges: true };

// The header's text buttons, as shown.
function buttons(patch) {
  const html = renderToStaticMarkup(
    <EditorHeader sourceLabel="a.jpg" {...editable} {...patch} onSaveAs={() => {}} onOverwrite={() => {}} onClose={() => {}} t={(key) => key} />,
  );
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .map(([, attrs, inner]) => ({
      label: inner.replace(/<[^>]*>/g, "").replace("overlay.", ""),
      title: /title="([^"]*)"/.exec(attrs)?.[1].replace("overlay.", ""),
      disabled: / disabled=/.test(attrs),
      secondary: /data-secondary/.test(attrs),
      // The save's spinner turns in steps (index.css .spinner-steps).
      spins: /spinner-steps/.test(inner),
    }))
    .filter((button) => button.label);
}

describe("the editor's two saves", () => {
  it("are Save As, then Overwrite as the main one, with their keys", () => {
    expect(buttons()).toEqual([
      { label: "saveAs", title: "saveAs (⇧⌘S / ⇧⌘E)", disabled: false, secondary: true, spins: false },
      { label: "overwrite", title: "overwrite (⌘S)", disabled: false, secondary: false, spins: false },
    ]);
  });

  it("shows Export on Save As except when the key exports split panels", () => {
    expect(buttons()[0].title).toBe("saveAs (⇧⌘S / ⇧⌘E)");
    expect(buttons({ split: true })[0].title).toBe("saveAs (⇧⌘S)");
  });

  it("leave only Save As to a photo with nothing to overwrite it with", () => {
    expect(buttons({ hasChanges: false }).map(({ disabled, secondary }) => [disabled, secondary])).toEqual([[false, true], [true, false]]);
  });

  it("make Save As the main one where the format can't be overwritten, and say why", () => {
    expect(buttons({ canOverwrite: false })).toEqual([
      { label: "saveAs", title: "saveAs (⇧⌘S / ⇧⌘E)", disabled: false, secondary: false, spins: false },
      { label: "overwrite", title: "overwriteUnsupported", disabled: true, secondary: true, spins: false },
    ]);
  });

  it("make Save As the main one where the edit is saved smaller than the photo, and say why", () => {
    expect(buttons({ canOverwrite: false, overwriteReason: "size" })).toEqual([
      { label: "saveAs", title: "saveAs (⇧⌘S / ⇧⌘E)", disabled: false, secondary: false, spins: false },
      { label: "overwrite", title: "overwriteRefused.size", disabled: true, secondary: true, spins: false },
    ]);
  });

  it("wait for the picture, and for each other: the one going on shows it", () => {
    expect(buttons({ ready: false }).every((button) => button.disabled)).toBe(true);
    for (const [saving, at] of [["saveAs", 0], ["overwrite", 1]]) {
      const both = buttons({ saving });
      expect(both.every((button) => button.disabled)).toBe(true);
      expect(both.map((button) => button.spins)).toEqual([at === 0, at === 1]);
      expect(both[at].label).toBe("saving");
    }
  });

  // index.css shades the spinner's spokes by their order (.spinner-steps > :nth-child(n)):
  // lucide's Loader draws them clockwise from the top. Were it to draw them in another
  // order, the bright spoke and the fading ones behind it would be scattered.
  it("draws the save's spinner's eight spokes clockwise from the top", () => {
    const html = renderToStaticMarkup(
      <EditorHeader sourceLabel="a.jpg" {...editable} saving="saveAs" onSaveAs={() => {}} onOverwrite={() => {}} onClose={() => {}} t={(key) => key} />,
    );
    const spinner = /<svg[^>]*spinner-steps[^>]*>(.*?)<\/svg>/.exec(html)?.[1] ?? "";
    expect([...spinner.matchAll(/<path d="([^"]*)"/g)].map(([, d]) => d)).toEqual([
      "M12 2v4", "m16.2 7.8 2.9-2.9", "M18 12h4", "m16.2 16.2 2.9 2.9",
      "M12 18v4", "m4.9 19.1 2.9-2.9", "M2 12h4", "m4.9 4.9 2.9 2.9",
    ]);
  });

  it("are one, the Save it was, on the web", () => {
    expect(buttons({ offersOverwrite: false, canOverwrite: false })).toEqual([
      { label: "saveButton", title: "save (⇧⌘E)", disabled: false, secondary: false, spins: false },
    ]);
  });
});

// What else is in the bar, as the header makes it.
describe("the editor's top bar", () => {
  const header = (patch) => elementsOf(EditorHeader({ sourceLabel: "a.jpg", ...editable, t: (key) => key, ...patch }));
  const byId = (elements, id) => elements.find((el) => el.props["data-testid"] === id).props;

  it("has Undo and Redo, each named, and greyed while there is nothing for it to do", () => {
    const [onUndo, onRedo] = [vi.fn(), vi.fn()];
    const elements = header({ onUndo, onRedo, canUndo: true, canRedo: false });
    const [undo, redo] = ["editor-undo", "editor-redo"].map((id) => byId(elements, id));
    expect([undo, redo].map((button) => [button.title, button["aria-label"], button.disabled])).toEqual([
      ["overlay.undo", "overlay.undo", false], ["overlay.redo", "overlay.redo", true],
    ]);
    undo.onClick();
    expect([onUndo.mock.calls.length, onRedo.mock.calls.length]).toEqual([1, 0]);
    redo.onClick();
    expect(onRedo).toHaveBeenCalledTimes(1);
  });

  // Undo leads away from a picture that can't be read, and is there while a save goes on.
  it("has them by the history alone, whatever else is greyed", () => {
    const elements = header({ canUndo: true, canRedo: true, ready: false, saving: "saveAs" });
    expect(["editor-undo", "editor-redo"].map((id) => byId(elements, id).disabled)).toEqual([false, false]);
    expect(elements.find((el) => el.type === ExportMenu).props.disabled).toBe(true);
  });

  it("opens the photo's versions under its name, which close before one is compared; one with none has its name alone", () => {
    const versions = { rows: [], onUse() {}, onCompare: vi.fn() };
    const popover = header({ versions }).find((el) => el.type === HeaderPopover).props;
    expect([popover.testId, popover.title]).toEqual(["versions-menu", "image.versions.title"]);
    expect(elementsOf(popover.label).some((el) => el.props.children === "a.jpg")).toBe(true);
    const close = vi.fn(() => { expect(versions.onCompare).not.toHaveBeenCalled(); });
    const section = popover.children(close);
    expect(section).toMatchObject({ type: VersionsSection, props: { rows: versions.rows, onUse: versions.onUse } });
    section.props.onCompare("s2");
    expect([close.mock.calls.length, versions.onCompare.mock.calls]).toEqual([1, [["s2"]]]);

    const without = header();
    expect(without.some((el) => el.type === HeaderPopover)).toBe(false);
    expect(without.some((el) => el.props.children === "a.jpg")).toBe(true);
  });

  it("gives the export menu the size it is saved at, none in Split, and says whether files go by a preset here", () => {
    const menu = (patch) => header(patch).find((el) => el.type === ExportMenu).props;
    const exportSize = { size: "3000 × 2000" };
    expect(menu({ exportSize, showPresets: true })).toEqual({ size: exportSize, hasPresets: true, disabled: false });
    expect(menu({ showPresets: false })).toMatchObject({ size: null, hasPresets: false });
    expect(menu({ exportSize, choosing: true }).disabled).toBe(true);
  });
});
