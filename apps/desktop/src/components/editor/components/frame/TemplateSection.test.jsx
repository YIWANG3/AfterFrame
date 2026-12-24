// The Frame panel's templates: which one is marked as on, what the "⋯" of one of mine
// offers, when Clear is there, and the row of what of the one that is on was changed.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import InlineEdit from "../../../InlineEdit";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import MoreMenu from "./MoreMenu";
import TemplateCell from "./TemplateCell";
import TemplateSection from "./TemplateSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key, options) => (options?.name ? `${key} ${options.name}` : options?.count !== undefined ? `${key} ${options.count}` : key) }),
}));
const confirmed = vi.hoisted(() => ({ answer: true, asked: [] }));
vi.mock("../../../confirm", () => ({ confirm: async (options) => { confirmed.asked.push(options.title); return confirmed.answer; } }));

const MINE = { id: "user:1", kind: "layers", name: "Mine", version: 1 };
const TEMPLATES = [MINE, ...FRAME_TEMPLATES.slice(0, 3)];
const BAR = FRAME_TEMPLATES[0].id;

function section(props = {}) {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const host = hookHost(TemplateSection, {
    templates: TEMPLATES, thumbs: new Map(), cellAspect: 1,
    onApplyPreset: record("apply"), onClearPreset: record("clear"), onSaveTemplate: record("save"),
    onRenameTemplate: record("rename"), onDuplicateTemplate: record("duplicate"), onDeleteTemplate: record("delete"),
    onRestoreAll: record("restoreAll"), onRestoreRemoved: record("restoreRemoved"),
    ...props,
  });
  // The section's own, and in the place of each cell what it draws.
  const elements = () => elementsOf(host.tree).flatMap((el) => (el.type === TemplateCell ? elementsOf(hookHost(TemplateCell, el.props).tree) : [el]));
  return { host, calls, elements };
}
// Each cell's button, by the template's id.
const cellButtons = (elements) => Object.fromEntries(elements
  .filter((el) => el.props?.["data-frame-template"])
  .map((cell) => [cell.props["data-frame-template"], elementsOf(cell.props.children).find((el) => el.type === "button")]));
const clearButton = (elements) => elements.find((el) => el.type === "button" && el.props.children === "border.clear") ?? null;

describe("the templates", () => {
  it("mark the one that is on, and no other", () => {
    const buttons = cellButtons(section({ current: BAR }).elements());
    expect(Object.entries(buttons).filter(([, button]) => button.props["aria-current"]).map(([id]) => id)).toEqual([BAR]);
    expect(buttons[BAR].props["aria-current"]).toBe("true");
    expect(buttons[BAR].props.className).toContain("ring-inset");
    expect(Object.values(cellButtons(section().elements())).some((button) => button.props["aria-current"])).toBe(false);
  });

  it("put one on when it is clicked, the one that is on too", () => {
    const { calls, elements } = section({ current: BAR });
    cellButtons(elements())[BAR].props.onClick();
    expect(calls).toEqual([["apply", FRAME_TEMPLATES[0]]]);
  });

  it("give one of mine a ⋯ to rename, duplicate or delete it, and the built-in ones none", async () => {
    const { host, calls, elements } = section();
    const menus = elements().filter((el) => el.type === MoreMenu);
    expect(menus.map((el) => el.props.data)).toEqual([{ "data-frame-template-more": MINE.id }]);
    const items = menus[0].props.items;
    expect(items.map(({ key, label }) => [key, label])).toEqual([["rename", "border.rename"], ["duplicate", "border.duplicate"], ["delete", "border.delete"]]);

    items[0].onSelect();
    host.render();
    const naming = elements().find((el) => el.type === InlineEdit);
    expect(naming.props.initial).toBe("Mine");
    await naming.props.onConfirm("Ours");
    host.render();
    expect(elements().some((el) => el.type === InlineEdit)).toBe(false);
    items[1].onSelect();
    await items[2].onSelect();
    expect(calls).toEqual([["rename", MINE.id, "Ours"], ["duplicate", MINE.id, "border.copyName Mine"], ["delete", MINE.id]]);
    expect(confirmed.asked).toEqual(["border.deleteTitle Mine"]);
  });

  it("have a name under one of mine alone: a built-in one's is its title", () => {
    const names = section().elements().filter((el) => el.props.className?.includes("truncate")).map((el) => el.props.children);
    expect(names).toEqual(["Mine"]);
    expect(cellButtons(section().elements())[BAR].props.title).toBe(`border.templateNames.${BAR}`);
  });

  it("offer Clear only while a template is on", () => {
    expect(clearButton(section().elements())).toBeNull();
    const { calls, elements } = section({ current: BAR });
    // Clicked, not from the keys (keyboardFocused asks of an element of the page).
    vi.stubGlobal("Element", class {});
    try {
      clearButton(elements()).props.onClick({ currentTarget: {} });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toEqual([["clear"]]);
  });
});

describe("what of the template that is on was changed", () => {
  // keyboardFocused asks whether a button has the keyboard's focus: these are clicked.
  beforeEach(() => { vi.stubGlobal("Element", class {}); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const byTestId = (elements, testId) => elements.find((el) => el.props?.["data-testid"] === testId) ?? null;
  const removedMenu = (elements) => elements.find((el) => el.type === MoreMenu && el.props.data["data-testid"] === "instance-removed") ?? null;
  const REMOVED = [{ key: "model", label: "EOS R5" }, { key: "exif", label: "50mm f/1.8" }];

  it("is not there while nothing is", () => {
    const elements = section({ current: BAR }).elements();
    expect([byTestId(elements, "instance-changed"), byTestId(elements, "instance-restore-all"), removedMenu(elements)]).toEqual([null, null, null]);
  });

  it("says how many are changed, and restores all of them", () => {
    const { calls, elements } = section({ current: BAR, changed: 2 });
    expect(byTestId(elements(), "instance-changed").props.children).toBe("instance.changed 2");
    expect(removedMenu(elements())).toBeNull();
    byTestId(elements(), "instance-restore-all").props.onClick({ currentTarget: {} });
    expect(calls).toEqual([["restoreAll"]]);
  });

  it("lists those deleted to put back one by one, and has Restore all for them too", () => {
    const { calls, elements } = section({ current: BAR, removed: REMOVED });
    expect(byTestId(elements(), "instance-changed")).toBeNull();
    expect(byTestId(elements(), "instance-restore-all")).not.toBeNull();
    const menu = removedMenu(elements());
    expect(menu.props.title).toBe("instance.removed 2");
    expect(menu.props.items.map(({ key, label, data }) => [key, label, data])).toEqual([
      ["model", "EOS R5", { "data-instance-removed": "model" }], ["exif", "50mm f/1.8", { "data-instance-removed": "exif" }],
    ]);
    menu.props.items[1].onSelect({ currentTarget: {} });
    expect(calls).toEqual([["restoreRemoved", "exif"]]);
  });
});
