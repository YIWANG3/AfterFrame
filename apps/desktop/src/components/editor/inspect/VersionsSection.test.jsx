// The photo's versions: the list, which one is in use, another put in use and one compared with
// the original, what one that can't be used says; and the button that saves a new one.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { Section } from "../text/controls";
import VersionsSection from "./VersionsSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.number ? `${key} ${values.number}` : values?.name ? `${key}: ${values.name}` : key) }) }));

const version = (sid, via, number, more) => ({ sid, via, number, inUse: false, size: { w: 6000, h: 4000 }, state: "ready", canUse: true, ...more });
const ORIGINAL = version("s1", null, 1);
const REPAINT = version("s2", "repaint", 1, { size: { w: 2048, h: 1365 } });
const SAVED = version("s3", "flatten", 1, { inUse: true });
const ROWS = [ORIGINAL, REPAINT, SAVED];
const AWAY = ["missing", "offline", "notInLibrary"];

const opened = (props) => {
  const { tree } = hookHost(VersionsSection, { rows: ROWS, onUse() {}, onCompare() {}, ...props });
  expect(tree.type).toBe(Section);
  const elements = elementsOf(tree);
  const inRow = (sid, testId) => elementsOf(elements.find((el) => el.props["data-version"] === sid)).find((el) => el.props["data-testid"] === testId)?.props;
  return {
    title: tree.props.label,
    save: tree.props.action?.props,
    rows: elements.filter((el) => el.props["data-version"]),
    use: (sid) => inRow(sid, "version-use"),
    compare: (sid) => inRow(sid, "version-compare"),
  };
};
// What a row's button reads, its name and what is beside it.
const reads = ({ children }) => elementsOf(children).map((el) => el.props.children);

describe("the photo's versions", () => {
  it("are listed, each with its name and size, the one in use pressed", () => {
    const { title, rows, use } = opened();
    expect(title).toBe("image.versions.title");
    expect(rows.map((row) => row.key)).toEqual(["s1", "s2", "s3"]);
    expect(["s1", "s2", "s3"].map((sid) => [...reads(use(sid)), use(sid)["aria-pressed"]])).toEqual([
      ["image.versions.original", "6000 × 4000", false],
      ["image.versions.repaint 1", "2048 × 1365", false],
      ["image.versions.saved 1", "6000 × 4000", true],
    ]);
    // One saved with the edit whose size nobody has read yet.
    expect(reads(opened({ rows: [ORIGINAL, { ...REPAINT, size: null }] }).use("s2"))).toEqual(["image.versions.repaint 1", null]);
  });

  it("are the original alone until there is another, in use, with nothing to compare; none before they are read", () => {
    const { rows, use, compare } = opened({ rows: [{ ...ORIGINAL, inUse: true }] });
    expect(rows.map((row) => row.key)).toEqual(["s1"]);
    expect([...reads(use("s1")), use("s1")["aria-pressed"], compare("s1")]).toEqual(["image.versions.original", "6000 × 4000", true, undefined]);
    expect(opened({ rows: [] }).rows).toEqual([]);
  });

  it("the one pressed is put in use, and the one in use is kept: pressed while another is on its way, it is the last word", () => {
    const onUse = vi.fn();
    const { use } = opened({ rows: [ORIGINAL, { ...REPAINT, state: "preparing" }, SAVED], onUse });
    for (const sid of ["s2", "s3", "s1"]) use(sid).onClick();
    expect(onUse.mock.calls).toEqual([["s2"], ["s3"], ["s1"]]);
    // Its file gone it is in use all the same.
    opened({ rows: [ORIGINAL, { ...SAVED, state: "missing", canUse: false }], onUse }).use("s3").onClick();
    expect(onUse.mock.lastCall).toEqual(["s3"]);
  });

  it("each but the original is compared with it, by a button that is always there and names it", () => {
    const onCompare = vi.fn();
    const { rows, compare } = opened({ onCompare });
    expect(compare("s1")).toBeUndefined();
    for (const sid of ["s2", "s3"]) compare(sid).onClick();
    expect(onCompare.mock.calls).toEqual([["s2"], ["s3"]]);
    expect([compare("s2")["aria-label"], compare("s2").title]).toEqual(Array(2).fill("image.versions.compare: image.versions.repaint 1"));
    // Nothing of a row waits for the pointer to be over it.
    expect(rows.flatMap(elementsOf).map((el) => el.props.className).join(" ")).not.toMatch(/opacity-0|invisible|group-hover/);
  });

  it("one that is not ready says what it is in place of its size, in a word of both languages", () => {
    const states = ["preparing", "changed", "lut", ...AWAY];
    for (const state of states) {
      expect(reads(opened({ rows: [ORIGINAL, { ...REPAINT, state }] }).use("s2"))[1], state).toBe(`image.versions.state.${state}`);
    }
    for (const strings of [en, zh]) expect(Object.keys(strings.image.versions.state).sort()).toEqual(states.sort());
  });

  it("one that can't be used stays there, greyed, and does nothing; one that changed can be", () => {
    const [onUse, onCompare] = [vi.fn(), vi.fn()];
    const of = (row) => opened({ rows: [ORIGINAL, { ...REPAINT, ...row }], onUse, onCompare });
    for (const state of AWAY) {
      const { use, compare } = of({ state, canUse: false });
      for (const button of [use("s2"), compare("s2")]) {
        // Not `disabled`, which would let go of the keys' focus.
        expect([button["aria-disabled"], button.disabled], state).toEqual([true, undefined]);
        button.onClick();
      }
    }
    expect([onUse.mock.calls, onCompare.mock.calls]).toEqual([[], []]);
    const { use, compare } = of({ state: "changed" });
    expect([use("s2")["aria-disabled"], compare("s2")["aria-disabled"]]).toEqual([undefined, undefined]);
    use("s2").onClick();
    compare("s2").onClick();
    expect([onUse.mock.calls, onCompare.mock.calls]).toEqual([[["s2"]], [["s2"]]]);
  });

  it("is compared by its file: not where that is away, though it is in use; where it is on its way it is", () => {
    const greyed = (row) => [opened({ rows: [ORIGINAL, { ...REPAINT, ...row }] })].map(({ use, compare }) => [!!use("s2")["aria-disabled"], !!compare("s2")["aria-disabled"]])[0];
    for (const state of AWAY) expect(greyed({ state, inUse: true, canUse: false }), state).toEqual([false, true]);
    expect(greyed({ state: "preparing" })).toEqual([false, false]);
  });

  it("is compared with nothing where the original's file is away: an edit on a repaint is opened without it", () => {
    const onCompare = vi.fn();
    for (const state of ["missing", "offline"]) {
      const { use, compare } = opened({ rows: [{ ...ORIGINAL, state, canUse: false }, REPAINT, SAVED], onCompare });
      expect(["s2", "s3"].map((sid) => [use(sid)["aria-disabled"], compare(sid)["aria-disabled"]]), state).toEqual(Array(2).fill([undefined, true]));
      compare("s2").onClick();
    }
    expect(onCompare).not.toHaveBeenCalled();
  });
});

describe("a new version", () => {
  const NEW = { onSave() {}, disabled: false, reason: null, busy: false };

  it("is saved by the button by the heading, with one version as with more; none where nothing is saved", () => {
    const onSave = vi.fn();
    for (const rows of [[ORIGINAL], ROWS]) {
      const { save } = opened({ rows, newVersion: { ...NEW, onSave } });
      expect([save["data-testid"], save.children[1], save["aria-disabled"], save.title]).toEqual(["image-new-version", "image.newVersion", undefined, undefined]);
      save.onClick();
    }
    expect(onSave.mock.calls).toEqual([[], []]);
    expect(opened().save).toBeUndefined();
  });

  it("can't be saved while it is being saved, which it says, nor where there is a reason, its title; the keys stay on it", () => {
    const onSave = vi.fn();
    const button = (patch) => opened({ newVersion: { ...NEW, onSave, ...patch } }).save;
    const spins = ({ children: [icon] }) => /spinner-steps/.test(icon.props.className);
    const [saving, refused] = [button({ busy: true }), button({ disabled: true, reason: "Nothing to save" })];
    expect([saving.children[1], spins(saving), saving.title]).toEqual(["overlay.saving", true, undefined]);
    expect([refused.children[1], spins(refused), refused.title]).toEqual(["image.newVersion", false, "Nothing to save"]);
    for (const props of [saving, refused]) {
      expect([props["aria-disabled"], props.disabled]).toEqual([true, undefined]);
      // One the pointer goes through has no title to show.
      expect(props.className).not.toContain("pointer-events-none");
      props.onClick();
    }
    expect(onSave).not.toHaveBeenCalled();
  });
});
