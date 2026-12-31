// The library in the editor's right card: read when it is shown, searched, and each sticker
// with a star and a delete that are always there; pressed on, one is given on.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../src/testing/effectHost";
import { elementsOf } from "../../../src/testing/hookHost";
import { TextInput } from "../../../src/ui";
import en from "./locales/en.json";
import zh from "./locales/zh-CN.json";
import StickerLibrary from "./StickerLibrary";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/effectHost")).hooks }));
const words = vi.hoisted(() => ({ t: null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, given) => words.t(key, given) }) }));
const api = vi.hoisted(() => ({ stickerList: null, stickerToggleStar: null, stickerDelete: null }));
vi.mock("../../../src/api", () => ({ default: api }));
const keys = vi.hoisted(() => ({ areEditors: true })); // false: a dialog is open over it
vi.mock("../../../src/ui/layers", async (original) => ({ ...(await original()), useOwnsKeys: () => () => keys.areEditors }));
const dialog = vi.hoisted(() => ({ confirm: null }));
vi.mock("../../../src/components/confirm", () => ({ confirm: (options) => dialog.confirm(options) }));

const DISC = { id: "a", name: "Red disc", sourceLabel: "subject.png", path: "/s/a.png", thumbPath: "/s/a.thumb.png", starred: false };
const CAT = { id: "b", name: null, sourceLabel: "cat.heic", path: "/s/b.png", starred: true };

let kept;
beforeEach(() => {
  kept = [DISC, CAT];
  keys.areEditors = true;
  words.t = (key, given) => (given ? `${key} ${Object.values(given)[0]}` : key);
  api.stickerList = vi.fn(async () => kept);
  api.stickerToggleStar = vi.fn(async (id) => { kept = kept.map((s) => (s.id === id ? { ...s, starred: !s.starred } : s)); });
  api.stickerDelete = vi.fn(async (id) => { kept = kept.filter((s) => s.id !== id); });
  dialog.confirm = vi.fn(async () => true);
});

const settled = () => new Promise((resolve) => { setTimeout(resolve); });
async function shown(props = {}) {
  const host = effectHost(StickerLibrary, { onPick() {}, onEscape() {}, ...props });
  await settled();
  return host;
}
// The cells are a component of their own, with no state: drawn as they stand.
const inside = (el) => (el.props.sticker ? el.type(el.props) : el.props.children);
const drawn = (host) => elementsOf(host.result).flatMap((el) => (el.props.sticker ? elementsOf(inside(el)) : [el]));
const all = (host, testId) => drawn(host).filter((el) => el.props["data-testid"] === testId);
const textsOf = (node) => {
  if (Array.isArray(node)) return node.flatMap(textsOf);
  if (typeof node === "string") return [node];
  return node?.props ? textsOf(inside(node)) : [];
};
const text = (host) => textsOf(host.result).join(" | ");
const field = (host) => drawn(host).find((el) => el.type === TextInput).props;
const pictures = (host) => drawn(host).filter((el) => el.type === "img").map((el) => el.props.src);

describe("the sticker library", () => {
  it("shows every sticker by its thumbnail, with its name, and how many there are", async () => {
    const host = await shown();
    expect(pictures(host)).toEqual([expect.stringContaining("a.thumb.png"), expect.stringContaining("b.png")]);
    expect(text(host)).toContain("inLibrary 2");
    expect(text(host)).toContain("Red disc");
    expect(text(host)).toContain("cat.heic");
  });

  it("says nothing of an empty library before it is read, nor where it could not be", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    api.stickerList = vi.fn(async () => { throw new Error("no file"); });
    const host = effectHost(StickerLibrary, { onPick() {}, onEscape() {} });
    expect(text(host)).toBe("library");
    await settled();
    expect(text(host)).toBe("library");
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });

  it("says where a first one comes from", async () => {
    kept = [];
    expect(text(await shown())).toBe("library | inLibrary 0 | editor:text.noStickers");
  });

  it("has a search that does not take the focus by itself", async () => {
    expect(field(await shown()).autoFocus).toBeUndefined();
  });

  it("finds by the name and by the photo it is of, and says so where none is found", async () => {
    const host = await shown();
    const look = (query) => { field(host).onChange(query); return pictures(host).length; };
    expect([look(" DISC "), look("subject"), look("cat"), look("")]).toEqual([1, 1, 1, 2]);
    expect(text(host)).not.toContain("view.noMatch");
    expect(look(" dog ")).toBe(0);
    expect(text(host)).toContain("view.noMatch dog");
  });

  it("gives the sticker pressed on", async () => {
    const onPick = vi.fn();
    const host = await shown({ onPick });
    const cells = all(host, "sticker-item");
    expect(cells.map((el) => [el.type, el.props["aria-label"]])).toEqual([["button", "Red disc"], ["button", "cat.heic"]]);
    cells[1].props.onClick();
    expect(onPick.mock.calls).toEqual([[CAT]]);
  });

  it("has each one's star and delete always there, not under the pointer alone, and outside the picture's button", async () => {
    const host = await shown();
    expect(all(host, "sticker-star").map((el) => el.props.title)).toEqual(["star", "unstar"]);
    expect(all(host, "sticker-delete").map((el) => el.props.title)).toEqual(["delete", "delete"]);
    // Read out, each says which sticker's it is, and the star whether it is on.
    expect(all(host, "sticker-star").map((el) => [el.props["aria-label"], el.props["aria-pressed"]])).toEqual([["starNamed Red disc", false], ["starNamed cat.heic", true]]);
    expect(all(host, "sticker-delete").map((el) => el.props["aria-label"])).toEqual(["deleteNamed Red disc", "deleteNamed cat.heic"]);
    expect(drawn(host).filter((el) => /opacity-0|group-hover/.test(el.props.className ?? ""))).toEqual([]);
    for (const cell of all(host, "sticker-item")) expect(elementsOf(cell).filter((el) => el.type === "button")).toEqual([cell]);
    // Nothing takes a sticker that is dragged.
    expect(drawn(host).filter((el) => el.type === "img").map((el) => el.props.draggable)).toEqual([false, false]);
  });

  it("stars one, and shows it", async () => {
    const host = await shown();
    all(host, "sticker-star")[0].props.onClick();
    await settled();
    expect(api.stickerToggleStar.mock.calls).toEqual([["a"]]);
    expect(all(host, "sticker-star").map((el) => el.props.title)).toEqual(["unstar", "unstar"]);
  });

  it("asks before it deletes one, by its name, in the app's own dialog", async () => {
    for (const [locale, question] of [[en, "Delete this sticker?"], [zh, "删除这个贴纸?"]]) {
      words.t = (key, given = {}) => (locale[key] ?? key).replace("{{label}}", given.label);
      dialog.confirm = vi.fn(async () => false);
      const host = await shown();
      all(host, "sticker-delete")[0].props.onClick();
      await settled();
      expect(dialog.confirm.mock.calls).toEqual([[{
        title: question, message: "Red disc", confirmLabel: locale.delete, cancelLabel: "common:actions.cancel", danger: true,
      }]]);
      expect(api.stickerDelete).not.toHaveBeenCalled();
      expect(pictures(host)).toHaveLength(2);
    }
    // Its whole name, one of several lines too.
    words.t = (key, given = {}) => (en[key] ?? key).replace("{{label}}", given.label);
    kept = [{ ...DISC, name: "Red\ndisc" }];
    dialog.confirm = vi.fn(async () => false);
    all(await shown(), "sticker-delete")[0].props.onClick();
    expect(dialog.confirm.mock.calls[0][0].message).toBe("Red\ndisc");
    kept = [DISC, CAT];
    dialog.confirm = async () => true;
    const host = await shown();
    all(host, "sticker-delete")[0].props.onClick();
    await settled();
    expect(api.stickerDelete.mock.calls).toEqual([["a"]]);
    expect(pictures(host)).toEqual([expect.stringContaining("b.png")]);
  });
});

describe("Escape in the search", () => {
  const press = (host, key, { isComposing = false, repeat = false } = {}) => {
    const event = { key, repeat, nativeEvent: { isComposing }, preventDefault: vi.fn() };
    field(host).onKeyDown(event);
    return event.preventDefault.mock.calls.length;
  };

  it("is given on, once, and is then nobody else's; not the one that ends an input method's word", async () => {
    const onEscape = vi.fn();
    const host = await shown({ onEscape });
    expect([press(host, "a"), press(host, "Escape", { isComposing: true })]).toEqual([0, 0]);
    expect(onEscape).not.toHaveBeenCalled();
    expect(press(host, "Escape")).toBe(1);
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("is none that is held down from before, nor one of a dialog over the editor", async () => {
    const onEscape = vi.fn();
    const host = await shown({ onEscape });
    expect(press(host, "Escape", { repeat: true })).toBe(0);
    keys.areEditors = false;
    expect(press(host, "Escape")).toBe(0);
    expect(onEscape).not.toHaveBeenCalled();
  });
});
