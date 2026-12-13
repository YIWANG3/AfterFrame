import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../../shortcuts/store", () => ({
  useShortcuts: () => {}, shortcutLabel: (id) => ({ "editor.save": "⌘S", "editor.saveAs": "⇧⌘S", "app.export": "⇧⌘E" })[id],
}));

import EditorHeader from "./EditorHeader";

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
