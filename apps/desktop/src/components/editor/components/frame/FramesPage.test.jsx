// The page of the frame templates: the user's own first, where there are any, then the
// presets, every one named; one put on by a click, and one of the user's renamed in place,
// duplicated and deleted.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import { Section } from "../../text/controls";
import FramesPage from "./FramesPage";
import MoreMenu from "./MoreMenu";
import TemplateCell, { TemplateNameField } from "./TemplateCell";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.name ? `${key} ${options.name}` : key) }) }));
const confirmed = vi.hoisted(() => ({ answer: true }));
vi.mock("../../../confirm", () => ({ confirm: async () => confirmed.answer }));

const MINE = [1, 2].map((n) => ({ id: `user:${n}`, kind: "layers", name: `Mine ${n}`, version: 1 }));
const PRESETS = FRAME_TEMPLATES.slice(0, 3);

function page(props = {}) {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const host = hookHost(FramesPage, {
    templates: [...MINE, ...PRESETS], thumbs: new Map([[PRESETS[1].id, "data:1"]]), cellAspect: 1.5,
    onApply: record("apply"), onRenameTemplate: record("rename"), onDuplicateTemplate: record("duplicate"), onDeleteTemplate: record("delete"),
    ...props,
  });
  const groups = () => elementsOf(host.tree).filter((el) => el.props["data-frame-group"]);
  const cells = (root = host.tree) => elementsOf(root).filter((el) => el.type === TemplateCell).map((el) => ({ ...el.props, drawn: elementsOf(hookHost(TemplateCell, el.props).tree) }));
  const cell = (id) => cells().find(({ template }) => template.id === id);
  const menu = (id) => cell(id).drawn.find((el) => el.type === MoreMenu)?.props.items ?? null;
  const field = () => elementsOf(groups()[0]).find((el) => el.type === TemplateNameField)?.props ?? null;
  return { host, calls, groups, cells, cell, menu, field };
}

describe("the page of the frame templates", () => {
  it("has the user's own first and then the presets, each group under its name", () => {
    const { groups, cells } = page();
    expect(groups().map((group) => [group.props["data-frame-group"], elementsOf(group).find((el) => el.type === Section).props.label, cells(group).map(({ template }) => template.id)])).toEqual([
      ["mine", "frame.yours", MINE.map(({ id }) => id)],
      ["presets", "border.presets", PRESETS.map(({ id }) => id)],
    ]);
  });

  it("has no group of the user's own where there are none", () => {
    expect(page({ templates: PRESETS }).groups().map((group) => group.props["data-frame-group"])).toEqual(["presets"]);
  });

  it("names every one under its picture, and marks the one that is on", () => {
    const { cells } = page({ current: PRESETS[1].id });
    const names = cells().map(({ drawn }) => drawn.find((el) => el.props.className?.includes("truncate")).props.children);
    expect(names).toEqual(["Mine 1", "Mine 2", ...PRESETS.map(({ id }) => `border.templateNames.${id}`)]);
    const pictures = cells().map(({ drawn }) => drawn.find((el) => el.type === "button").props);
    expect(pictures.map((props) => props["aria-current"])).toEqual([undefined, undefined, undefined, "true", undefined]);
    expect(pictures[3].children.props.src).toBe("data:1");
    expect(pictures[0].style).toEqual({ aspectRatio: "1.5" });
  });

  it("puts one on by a click of its picture", () => {
    const { calls, cell } = page();
    cell(PRESETS[2].id).drawn.find((el) => el.type === "button").props.onClick();
    expect(calls).toEqual([["apply", PRESETS[2]]]);
  });

  it("renames one of the user's in a field over their group", () => {
    const { host, calls, menu, field } = page();
    expect([menu(PRESETS[0].id), field()]).toEqual([null, null]);
    menu("user:2").find(({ key }) => key === "rename").onSelect();
    host.render();
    expect(field().initial).toBe("Mine 2");
    field().onConfirm("Ours");
    host.render();
    expect([field(), calls]).toEqual([null, [["rename", "user:2", "Ours"]]]);
    menu("user:1").find(({ key }) => key === "rename").onSelect();
    host.render();
    field().onCancel();
    host.render();
    expect([field(), calls.length]).toEqual([null, 1]);
  });

  it("duplicates one, and deletes one once that is confirmed", async () => {
    const { calls, menu } = page();
    const [, duplicate, remove] = menu("user:1");
    duplicate.onSelect();
    confirmed.answer = false;
    await remove.onSelect();
    expect(calls).toEqual([["duplicate", "user:1", "border.copyName Mine 1"]]);
    confirmed.answer = true;
    await remove.onSelect();
    expect(calls.slice(1)).toEqual([["delete", "user:1"]]);
  });
});
