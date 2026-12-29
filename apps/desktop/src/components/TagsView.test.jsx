// A tag's row on the Tags page: its name, its other spellings, how many photos have it, and its
// buttons, by the hooks they are found by.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../testing/effectHost";
import { elementsOf } from "../testing/hookHost";
import enNav from "../i18n/locales/en/nav.json";
import zhNav from "../i18n/locales/zh-CN/nav.json";
import InlineEdit from "./InlineEdit";
import TagsView from "./TagsView";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
vi.mock("react-i18next", () => {
  const t = (key, options) => (options?.count !== undefined ? `${key} ${options.count}` : key);
  const i18n = { language: "en" };
  return { useTranslation: () => ({ t, i18n }) };
});
vi.mock("../ui/useDismiss", () => ({ default() {} }));
vi.mock("./annotation/tagStore", () => ({
  groupLabel: (group) => group.name, tagLabel: (tag) => tag, invalidateTagGroups() {}, invalidateTags() {},
}));
const server = vi.hoisted(() => ({ calls: [], listed: null }));
vi.mock("../api", () => {
  const call = (name) => async (...args) => { server.calls.push([name, ...args]); };
  return { default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false, listTags: async () => server.listed, pinTag: call("pinTag"), renameTag: call("renameTag"), deleteTag: call("deleteTag") } };
});
vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900 });
vi.stubGlobal("document", { body: {} });
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });

const tag = (name, count, more) => ({ tag: name, count, pinned: false, aliases: [], ...more });
beforeEach(() => {
  Object.assign(server, {
    calls: [],
    listed: {
      groups: [{ group_id: "weather", name: "Weather", ai_fill: true, tags: [tag("fog", 1280, { aliases: ["mist", "haze"] }), tag("rain", 3, { pinned: true })] }],
      ungrouped: [tag("Kyoto", 1)],
    },
  });
});

const settled = () => new Promise((resolve) => { setTimeout(resolve); });
async function page(props) {
  const onOpenTag = vi.fn();
  const host = effectHost(TagsView, { onOpenTag, ...props });
  await settled();
  // A menu's own component is drawn where it is.
  const elements = () => elementsOf(host.result);
  const rowOf = (name) => elementsOf(elements().find((el) => el.props["data-tag-row"] === name));
  const by = (name, attribute) => rowOf(name).find((el) => el.props[attribute] === name)?.props ?? null;
  const menu = () => {
    const found = elements().find((el) => el.props.testId === "tag-row-menu");
    return found ? elementsOf(found.props.children) : null;
  };
  return { host, elements, rowOf, by, menu, onOpenTag };
}
const press = (at = {}) => ({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 6, ...at });

describe("a tag's row", () => {
  it("is there for each, with a box, its name, its pin and its menu", async () => {
    const { elements, by } = await page();
    expect(elements().filter((el) => el.props["data-tag-row"]).map((el) => el.props["data-tag-row"])).toEqual(["rain", "fog", "Kyoto"]);
    for (const name of ["rain", "fog", "Kyoto"]) {
      for (const hook of ["data-tag-select", "data-tag-open", "data-tag-pin", "data-tag-menu"]) expect(by(name, hook), `${name} ${hook}`).not.toBeNull();
    }
  });

  it("says how many photos have it in a number, and in words where it is rested on or read out", async () => {
    const { rowOf } = await page();
    const count = (name) => rowOf(name).filter((el) => el.type === "span" && el.props["aria-label"]).map(({ props }) => [props.children, props.title, props["aria-label"]]);
    expect([count("fog"), count("Kyoto")]).toEqual([[[1280, "tags.photos 1280", "tags.photos 1280"]], [[1, "tags.photos 1", "tags.photos 1"]]]);
    for (const { tags } of [enNav, zhNav]) expect(Object.entries(tags).filter(([key]) => /^photos(_|$)/.test(key)).every(([, words]) => words.includes("{{count}}"))).toBe(true);
  });

  it("opens the gallery by its name, and has its other spellings beside it, all of them where they are cut short", async () => {
    const { by, rowOf, onOpenTag } = await page();
    expect(by("fog", "data-tag-open").children).toBe("fog");
    by("fog", "data-tag-open").onClick();
    expect(onOpenTag.mock.calls).toEqual([["fog"]]);
    const spellings = (name) => rowOf(name).filter((el) => el.type === "span" && el.props.title && !el.props["aria-label"]).map(({ props }) => [props.children, props.title]);
    expect([spellings("fog"), spellings("Kyoto")]).toEqual([[["mist · haze", "mist · haze"]], []]);
  });

  it("is picked by its box", async () => {
    const { elements, by } = await page();
    const isPicked = () => [by("fog", "data-tag-select")["aria-checked"], elements().find((el) => el.props["data-tag-row"] === "fog").props["data-selected"], elements().some((el) => el.props["data-testid"] === "tags-selection-bar")];
    expect(isPicked()).toEqual([false, "false", false]);
    by("fog", "data-tag-select").onClick();
    expect(isPicked()).toEqual([true, "true", true]);
    by("fog", "data-tag-select").onClick();
    expect(isPicked()).toEqual([false, "false", false]);
  });

  it("is pinned and let go of by its pin, which says which", async () => {
    const { by } = await page();
    const pin = (name) => [by(name, "data-tag-pin")["aria-pressed"], by(name, "data-tag-pin").title];
    expect([pin("fog"), pin("rain")]).toEqual([[false, "tags.pin"], [true, "tags.unpin"]]);
    for (const name of ["fog", "rain"]) by(name, "data-tag-pin").onClick();
    expect(server.calls).toEqual([["pinTag", "fog", true], ["pinTag", "rain", false]]);
  });

  it("has a menu by its button and by a right click, at the pointer", async () => {
    const { elements, by, menu } = await page();
    expect(menu()).toBeNull();
    by("fog", "data-tag-menu").onClick(press({ clientX: 40, clientY: 50 }));
    expect(elements().find((el) => el.props.testId === "tag-row-menu").props.anchor).toMatchObject({ key: "fog", x: 40, y: 50 });
    expect(menu().filter((el) => el.type === "button").map((el) => el.props.children)).toEqual(["tags.open", "tags.moveTo", "tags.rename", "tags.pin", "tags.delete"]);
    elements().find((el) => el.props.testId === "tag-row-menu").props.onClose();
    expect(menu()).toBeNull();
    const event = press();
    event.preventDefault = vi.fn();
    elements().find((el) => el.props["data-tag-row"] === "rain").props.onContextMenu(event);
    expect(event.preventDefault).toHaveBeenCalled();
    // The one that is pinned.
    expect(menu().filter((el) => el.type === "button").map((el) => el.props.children)).toContain("tags.unpin");
  });

  it("is renamed where its name is, the rest of the row as it was", async () => {
    const { rowOf, by, menu } = await page();
    const field = () => rowOf("fog").find((el) => el.type === InlineEdit)?.props ?? null;
    const rename = () => { by("fog", "data-tag-menu").onClick(press()); menu().find((el) => el.props["data-tag-menu-rename"]).props.onClick(); };
    expect(field()).toBeNull();
    rename();
    expect([field().initial, by("fog", "data-tag-open"), by("fog", "data-tag-pin") !== null, by("fog", "data-tag-menu") !== null]).toEqual(["fog", null, true, true]);
    field().onCancel();
    expect([field(), by("fog", "data-tag-open").children]).toEqual([null, "fog"]);
    rename();
    field().onConfirm("mist");
    expect([field(), server.calls]).toEqual([null, [["renameTag", "fog", "mist"]]]);
  });
});
