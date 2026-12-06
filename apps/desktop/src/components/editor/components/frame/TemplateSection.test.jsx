// The Frame panel's templates: which one is marked as on, what the "⋯" of one of mine
// offers, and when Clear is there.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import MoreMenu from "./MoreMenu";
import TemplateSection from "./TemplateSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.name ? `${key} ${options.name}` : key) }) }));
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
    ...props,
  });
  const elements = () => elementsOf(host.tree);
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
    expect(elementsOf(host.tree).find((el) => el.props?.["data-frame-template-name"])).toBeTruthy();
    items[1].onSelect();
    await items[2].onSelect();
    expect(calls).toEqual([["duplicate", MINE.id, "border.copyName Mine"], ["delete", MINE.id]]);
    expect(confirmed.asked).toEqual(["border.deleteTitle Mine"]);
  });

  it("offer Clear only while a template is on", () => {
    expect(clearButton(section().elements())).toBeNull();
    const { calls, elements } = section({ current: BAR });
    clearButton(elements()).props.onClick();
    expect(calls).toEqual([["clear"]]);
  });
});
