// The templates in the frame's panel: none, the user's own and then the presets, every one named;
// which is marked as on; one put on by a click; one of the user's renamed in place, duplicated and
// deleted; and the name typed for a new one.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import InlineEdit from "../../../InlineEdit";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import MoreMenu from "./MoreMenu";
import TemplateCell from "./TemplateCell";
import TemplateSection from "./TemplateSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.name ? `${key} ${options.name}` : key) }) }));
const confirmed = vi.hoisted(() => ({ answer: true, asked: [] }));
vi.mock("../../../confirm", () => ({ confirm: async (options) => { confirmed.asked.push(options.title); return confirmed.answer; } }));

const MINE = [1, 2].map((n) => ({ id: `user:${n}`, kind: "layers", name: `Mine ${n}`, version: 1 }));
const PRESETS = FRAME_TEMPLATES.slice(0, 3);
const TEMPLATES = [...MINE, ...PRESETS];

function section(props = {}) {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const host = hookHost(TemplateSection, {
    templates: TEMPLATES, thumbs: new Map([[PRESETS[1].id, "data:1"]]),
    onApply: record("apply"), onClear: record("clear"), onNamed: record("named"),
    onRename: record("rename"), onDuplicate: record("duplicate"), onDelete: record("delete"),
    ...props,
  });
  const elements = () => elementsOf(host.tree);
  const cells = () => elements().filter((el) => el.type === TemplateCell).map((el) => ({ ...el.props, drawn: elementsOf(hookHost(TemplateCell, el.props).tree) }));
  const cell = (id) => cells().find(({ template }) => template.id === id);
  const picture = (id) => cell(id).drawn.find((el) => el.type === "button").props;
  const menu = (id) => cell(id).drawn.find((el) => el.type === MoreMenu)?.props ?? null;
  const none = () => elementsOf(elements().find((el) => el.props["data-frame-none"])).find((el) => el.type === "button").props;
  const all = () => elementsOf(host.tree.props.action)[0].props;
  // The fields names are typed in, by the cell each is in.
  const fields = () => cells().flatMap(({ template, drawn }) => drawn.filter((el) => el.type === InlineEdit).map((el) => [template.id, el.props]));
  return { host, calls, elements, cells, cell, picture, menu, none, all, fields };
}
const nameIn = (drawn) => drawn.find((el) => el.props.className?.includes("truncate"))?.props.children ?? null;

describe("the templates", () => {
  it("are none first, then the user's own, then the presets, every one under its name", () => {
    const { elements, cells } = section();
    const first = elements().findIndex((el) => el.type === TemplateCell);
    expect(elements().findIndex((el) => el.props["data-frame-none"])).toBeLessThan(first);
    expect(cells().slice(0, 2).map(({ template }) => template)).toEqual(MINE);
    expect(cells().map(({ template }) => template.id).sort()).toEqual(TEMPLATES.map(({ id }) => id).sort());
    for (const { template, drawn } of cells()) {
      const name = template.name && MINE.includes(template) ? template.name : `border.templateNames.${template.id}`;
      expect([nameIn(drawn), drawn.find((el) => el.type === "button").props.title]).toEqual([name, name]);
    }
  });

  // The row has two or three in sight.
  it("have one of each kind first of the presets, and the rest in their order", () => {
    const ids = section({ templates: FRAME_TEMPLATES }).cells().map(({ template }) => template.id);
    const picks = ["border-stack", "bar-dark", "blur-card", "camera-screen", "overlay-exif"];
    expect(ids.slice(0, picks.length)).toEqual(picks);
    expect(ids.slice(picks.length)).toEqual(FRAME_TEMPLATES.map(({ id }) => id).filter((id) => !picks.includes(id)));
  });

  it("mark the one that is on, and no other, and none where none is", () => {
    const lit = (current) => {
      const { cells, none } = section({ current });
      const on = cells().filter(({ drawn }) => drawn.find((el) => el.type === "button").props["aria-current"] === "true");
      return [none()["aria-pressed"], on.map(({ template }) => template.id)];
    };
    expect([lit(PRESETS[1].id), lit(MINE[0].id), lit(null)]).toEqual([[false, [PRESETS[1].id]], [false, [MINE[0].id]], [true, []]]);
  });

  it("show their pictures once they are made, in cells of one shape whatever the photo's", () => {
    const { picture } = section();
    expect(picture(PRESETS[1].id).children).toMatchObject({ type: "img", props: { src: "data:1" } });
    expect(picture(PRESETS[0].id).children.props["data-frame-thumb-pending"]).toBe("true");
    for (const { id } of TEMPLATES) expect([picture(id).className.includes("aspect-square"), picture(id).style]).toEqual([true, undefined]);
  });

  it("put one on when it is clicked, the one that is on too, and none by the first", () => {
    const { calls, picture, none } = section({ current: PRESETS[0].id });
    picture(PRESETS[2].id).onClick();
    picture(PRESETS[0].id).onClick();
    none().onClick();
    expect(calls.map(([name, template]) => [name, template?.id])).toEqual([["apply", PRESETS[2].id], ["apply", PRESETS[0].id], ["clear", undefined]]);
  });

  it("are a row, and all of them the same in a grid, in place", () => {
    const { host, elements, cells, all } = section({ current: PRESETS[1].id });
    const [ids, hasStrip] = [() => cells().map(({ template }) => template.id), () => elements().some((el) => el.props["data-frame-strip"])];
    const row = ids();
    expect([hasStrip(), all()["aria-expanded"], all().children]).toEqual([true, false, "frame.all"]);
    all().onClick();
    host.render();
    expect([hasStrip(), all()["aria-expanded"], all().children, ids()]).toEqual([false, true, "border.collapse", row]);
    expect(elements().some((el) => el.props["data-frame-none"])).toBe(true);
    all().onClick();
    host.render();
    expect(hasStrip()).toBe(true);
  });
});

describe("a template of the user's", () => {
  it("has a ⋯ to rename, duplicate or delete it, and the presets none", () => {
    const { cells, menu } = section();
    expect(cells().filter(({ template }) => menu(template.id)).map(({ template }) => template)).toEqual(MINE);
    expect(menu("user:1").data).toEqual({ "data-frame-template-more": "user:1" });
    expect(menu("user:1").items.map(({ key, label }) => [key, label])).toEqual([["rename", "border.rename"], ["duplicate", "border.duplicate"], ["delete", "border.delete"]]);
  });

  it("is renamed where its name is, the cell no higher for it", () => {
    const { host, calls, cell, menu, fields } = section();
    const rename = (id) => { menu(id).items.find(({ key }) => key === "rename").onSelect(); host.render(); };
    const nameRow = () => cell("user:2").drawn.find((el) => el.props.className?.includes("h-4")).props;
    expect([fields(), nameRow()["data-frame-template-name"]]).toEqual([[], undefined]);
    rename("user:2");
    expect(fields()).toEqual([["user:2", expect.objectContaining({ initial: "Mine 2" })]]);
    expect([nameRow()["data-frame-template-name"], menu("user:2")]).toEqual(["true", null]);
    fields()[0][1].onConfirm("Ours");
    host.render();
    expect([fields(), calls]).toEqual([[], [["rename", "user:2", "Ours"]]]);
    rename("user:1");
    fields()[0][1].onCancel();
    host.render();
    expect([fields(), calls.length]).toEqual([[], 1]);
  });

  it("is duplicated under a name of its own, and deleted once that is confirmed", async () => {
    const { calls, menu } = section();
    const [, duplicate, remove] = menu("user:1").items;
    duplicate.onSelect();
    confirmed.answer = false;
    await remove.onSelect();
    expect(calls).toEqual([["duplicate", "user:1", "border.copyName Mine 1"]]);
    confirmed.answer = true;
    await remove.onSelect();
    expect(calls.slice(1)).toEqual([["delete", "user:1"]]);
    expect(confirmed.asked).toEqual(Array(2).fill("border.deleteTitle Mine 1"));
  });
});

describe("the name of a new template", () => {
  const field = (props) => section(props).elements().find((el) => el.type === InlineEdit)?.props ?? null;

  it("is typed over the row, or over all of them, once it is asked for", () => {
    expect(field()).toBeNull();
    expect(field({ isNaming: true })).toMatchObject({ initial: "", placeholder: "frame.templateName" });
    const { host, elements, all } = section({ isNaming: true });
    all().onClick();
    host.render();
    expect(elements().some((el) => el.type === InlineEdit)).toBe(true);
  });

  it("is given, or that there is none", () => {
    const onNamed = vi.fn();
    field({ isNaming: true, onNamed }).onConfirm("Ours");
    field({ isNaming: true, onNamed }).onCancel({ key: "Escape" });
    expect(onNamed.mock.calls).toEqual([["Ours"], [null]]);
  });
});
