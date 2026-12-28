// What the frame says of the photo, in its panel: the camera's logos, a row for each text and
// logo there is, and a button for each that is not there yet.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../../testing/effectHost";
import { elementsOf } from "../../../../testing/hookHost";
import en from "../../../../i18n/locales/en/editor.json";
import zh from "../../../../i18n/locales/zh-CN/editor.json";
import { TextArea, TextInput } from "../../../../ui";
import { TOKEN_SOURCES } from "../../doc/frameInfo";
import RestoreDot from "../../text/RestoreDot";
import CameraLogosBlock from "../CameraLogosBlock";
import MyLogosRow from "../MyLogosRow";
import FrameInfo from "./FrameInfo";
import LogoColors from "./LogoColors";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/effectHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.name ? `${key} ${options.name}` : key) }) }));
const can = vi.hoisted(() => ({ upload: true }));
vi.mock("../../../../api", () => ({ default: { has: (name) => name === "importPersonalLogo" && can.upload, can: () => false } }));

const text = (id, token, words = id) => ({ id, kind: "text", token, text: words, isMine: false });
const logo = (id, isMine = false) => ({ id, kind: "logo", token: null, text: "", isMine, logoRef: { id } });
const CAMERA = { brandKey: "sony", brandMarks: [], modelMarks: [] };
const TOKENS = Object.keys(TOKEN_SOURCES);

beforeEach(() => { can.upload = true; });
afterEach(() => { vi.unstubAllGlobals(); });

function info(props = {}) {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const host = effectHost(FrameInfo, {
    rows: [], removed: [], isReady: true, changedOf: () => false, markOf: (row) => ({ mark: row.id }),
    ...Object.fromEntries(["onText", "onOpen", "onRemove", "onRestoreWords", "onRestoreRemoved", "onAddInfo", "onAddText", "onPlaceCameraLogo", "onChooseCameraLogo", "onColor", "onPlaceLogo"]
      .map((name) => [name, record(name)])),
    ...props,
  });
  const elements = () => elementsOf(host.result);
  const rowOf = (id) => elementsOf(elements().find((el) => el.props["data-frame-info-row"] === id));
  const named = (list, attribute, value) => list.find((el) => el.props[attribute] === value)?.props ?? null;
  const all = (type) => elements().filter((el) => el.type === type).map((el) => el.props);
  // What can be added: each button by what it says.
  const chips = () => elementsOf(elements().find((el) => el.props["data-token-menu"])).filter((el) => el.type === "button")
    .map(({ props }) => [elementsOf(props.children).at(-1).props.children, props]);
  const chip = (label) => chips().find(([said]) => said === label)?.[1] ?? null;
  const message = () => elements().find((el) => el.props.role === "status")?.props.children ?? null;
  return { host, calls, elements, rowOf, named, all, chips, chip, message };
}

describe("a text of the frame", () => {
  it("is a row under what it says of the photo, its words typed over in place", () => {
    const { calls, elements, rowOf } = info({ rows: [text("frame/model", "camera_model", "α7R V"), text("t1", null, "Kyoto")] });
    const rows = elements().filter((el) => el.props["data-frame-info-row"]);
    expect(rows.map(({ props }) => [props["data-frame-info-row"], props["data-token-row"]])).toEqual([["frame/model", "camera_model"], ["t1", undefined]]);
    const field = (id) => rowOf(id).find((el) => el.type === TextInput).props;
    expect([field("frame/model")["aria-label"], field("frame/model").value]).toEqual(["text.tokens.camera_model", "α7R V"]);
    expect([field("t1")["aria-label"], field("t1").value]).toEqual(["frame.freeText", "Kyoto"]);
    field("t1").onChange("Kyoto, 2026");
    expect(calls).toEqual([["onText", "t1", "Kyoto, 2026"]]);
  });

  it("of two lines has a field of two", () => {
    const { all } = info({ rows: [text("one", null, "a"), text("two", null, "a\nb")] });
    expect([all(TextInput).map(({ value }) => value), all(TextArea).map(({ value, rows }) => [value, rows])]).toEqual([["a"], [["a\nb", 2]]]);
  });

  it("keeps the field of two while the words are typed over, the last break taken out too: another would lose the focus", () => {
    const { all, host } = info({ rows: [text("two", null, "a\nb")] });
    host.render({ rows: [text("two", null, "a")] });
    expect([all(TextInput), all(TextArea).map(({ value, rows }) => [value, rows])]).toEqual([[], [["a", 2]]]);
  });

  it("leads by its name to its own panel, and is taken away by a cross that names it", () => {
    const { calls, rowOf, named } = info({ rows: [text("frame/model", "camera_model")] });
    named(rowOf("frame/model"), "title", "frame.style text.tokens.camera_model").onClick();
    const cross = named(rowOf("frame/model"), "data-frame-info-remove", "frame/model");
    expect([cross.title, cross["aria-label"]]).toEqual(Array(2).fill("frame.remove text.tokens.camera_model"));
    cross.onClick();
    expect(calls).toEqual([["onOpen", "frame/model"], ["onRemove", "frame/model"]]);
  });

  it("has the template's words put back where they were typed over, and there alone", () => {
    const { calls, rowOf, all } = info({ rows: [text("a", "date"), text("b", "exif")], changedOf: (id) => id === "b" });
    expect(all(RestoreDot)).toHaveLength(1);
    rowOf("b").find((el) => el.type === RestoreDot).props.onRestore("words", "button");
    expect(calls).toEqual([["onRestoreWords", "b"]]);
  });
});

describe("the camera's logos", () => {
  const blockOf = (props) => info({ cameraLogo: CAMERA, ...props }).all(CameraLogosBlock);

  it("are there with none in the frame, before everything else: one pressed is put in", () => {
    const { calls, elements, all } = info({ cameraLogo: CAMERA, rows: [text("a", "date")] });
    const [block, ...more] = all(CameraLogosBlock);
    expect([block.cameraLogo, block.current, more]).toEqual([CAMERA, null, []]);
    expect(elements().findIndex((el) => el.type === CameraLogosBlock)).toBeLessThan(elements().findIndex((el) => el.type === TextInput));
    block.onPick({ level: "brand", variant: "alpha" });
    expect(calls).toEqual([["onPlaceCameraLogo", { level: "brand", variant: "alpha" }, { gone: undefined }]]);
    // Nothing to take away yet, nor to open.
    const line = elements().find((el) => el.props["data-camera-logo-row"]);
    expect(elementsOf(line).filter((el) => el.type === "button")).toEqual([]);
  });

  it("have the one in the frame marked: another pressed takes its place", () => {
    const { calls, all, rowOf, named } = info({ cameraLogo: CAMERA, rows: [text("a", "date"), logo("frame/logo")] });
    const [block] = all(CameraLogosBlock);
    expect(block.current).toEqual({ mark: "frame/logo" });
    block.onPick({ level: "model" });
    block.onChoose("mine", "brand");
    named(rowOf("frame/logo"), "data-frame-info-remove", "frame/logo").onClick();
    named(rowOf("frame/logo"), "title", "frame.style frame.cameraLogos").onClick();
    expect(calls).toEqual([
      ["onPlaceCameraLogo", { level: "model" }, { id: "frame/logo" }], ["onChooseCameraLogo", "mine", "brand"],
      ["onRemove", "frame/logo"], ["onOpen", "frame/logo"],
    ]);
  });

  it("put back the template's own place where it was deleted", () => {
    const { calls, all } = info({ cameraLogo: CAMERA, removed: [{ key: "model", label: "α7R V", token: "camera_model", isLogo: false }, { key: "logo", label: "Logo", token: null, isLogo: true }] });
    all(CameraLogosBlock)[0].onPick({ level: "brand" });
    expect(calls).toEqual([["onPlaceCameraLogo", { level: "brand" }, { gone: "logo" }]]);
  });

  it("are a line for each there is of them in the frame, and one of the user's own is a row like a text's", () => {
    expect(blockOf({ rows: [logo("one"), logo("two"), logo("mine", true)] }).map(({ current }) => current)).toEqual([{ mark: "one" }, { mark: "two" }]);
    const { calls, rowOf } = info({ cameraLogo: CAMERA, rows: [logo("mine", true)] });
    const [name, own] = rowOf("mine").filter((el) => el.type === "button").map((el) => el.props);
    expect([name.children, own.children]).toEqual(["layers.names.logo", "frame.customLogos"]);
    own.onClick();
    expect(calls).toEqual([["onOpen", "mine"]]);
  });

  it("of a photo that has none there are no logos to press, and one of a camera's is a row", () => {
    const { all, rowOf } = info({ rows: [logo("frame/logo")] });
    expect(all(CameraLogosBlock)).toEqual([]);
    expect(rowOf("frame/logo").filter((el) => el.type === "button").map((el) => el.props.children).slice(0, 2)).toEqual(["frame.cameraLogos", "layers.names.logo"]);
  });
});

describe("a logo's colour", () => {
  it("is under it where it can have another, a camera's and one of the user's alike, and chosen for that one", () => {
    const VALUE = { chosen: null, color: "#141414", keepsOwn: false };
    const rows = [logo("frame/logo"), logo("mine", true), logo("drawn", true), text("a", "date")];
    const { calls, all, rowOf } = info({ cameraLogo: CAMERA, rows, colorOf: (id) => (id === "drawn" ? null : VALUE) });
    expect(all(LogoColors).map(({ value }) => value)).toEqual([VALUE, VALUE]);
    for (const id of ["frame/logo", "mine"]) rowOf(id).find((el) => el.type === LogoColors).props.onPick("#ff0000");
    expect(calls).toEqual([["onColor", "frame/logo", "#ff0000"], ["onColor", "mine", "#ff0000"]]);
  });
});

describe("what is not in the frame yet", () => {
  it("is a button each, those that are in it left out, all of them named in both languages", () => {
    const labels = (props) => info(props).chips().map(([label]) => label);
    expect(labels()).toEqual([...TOKENS.map((token) => `text.tokens.${token}`), "frame.freeText", "frame.myLogo"]);
    expect(labels({ rows: [text("a", "camera_model"), text("b", "date")] })).toEqual(["text.tokens.lens_model", "text.tokens.exif", "text.tokens.author", "frame.freeText", "frame.myLogo"]);
    for (const strings of [en, zh]) expect([...TOKENS, "missing", "noAuthor"].filter((key) => !strings.text.tokens[key])).toEqual([]);
  });

  it("is added as what it is bound to", () => {
    const { calls, chip } = info();
    chip("text.tokens.lens_model").onClick();
    expect(calls).toEqual([["onAddInfo", "lens_model", TOKEN_SOURCES.lens_model]]);
  });

  it("comes back as the template has it where it was deleted, a text that says nothing of the photo by its words", () => {
    const removed = [{ key: "model", label: "α7R V", token: "camera_model", isLogo: false }, { key: "by", label: "Shot on film", token: null, isLogo: false }, { key: "logo", label: "Logo", token: null, isLogo: true }];
    const { calls, chip, chips } = info({ removed });
    chip("text.tokens.camera_model").onClick();
    expect(chip("Shot on film")["data-frame-removed"]).toBe("by");
    chip("Shot on film").onClick();
    expect(calls).toEqual([["onRestoreRemoved", "model"], ["onRestoreRemoved", "by"]]);
    // A logo is put back by the camera's own.
    expect(chips().some(([label]) => label === "Logo")).toBe(false);
  });

  it("has one of a template's two logos that was deleted, beside the other", () => {
    const { calls, chip } = info({ cameraLogo: CAMERA, rows: [logo("frame/brand")], removed: [{ key: "model", label: "Logo", token: null, isLogo: true }] });
    chip("Logo").onClick();
    expect(calls).toEqual([["onRestoreRemoved", "model"]]);
  });

  it("says so where the photo has nothing of it, until something is added", async () => {
    const answers = { lens_model: false, author: false };
    const { chip, message, host } = info({ onAddInfo: async (token) => answers[token] });
    const press = async (token) => { chip(`text.tokens.${token}`).onClick(); await Promise.resolve(); await Promise.resolve(); };
    expect(message()).toBeNull();
    await press("lens_model");
    expect(message()).toBe("text.tokens.missing");
    await press("author");
    expect(message()).toBe("text.tokens.noAuthor");
    await press("date");
    expect(message()).toBeNull();
    await press("lens_model");
    host.render({ removed: [{ key: "model", label: "α7R V", token: "camera_model", isLogo: false }] });
    await press("camera_model");
    expect(message()).toBeNull();
  });

  it("a text added is typed in at once, all of it selected; one that came by itself is not", () => {
    vi.stubGlobal("CSS", { escape: (id) => id });
    const { host, calls, elements, chip } = info({ rows: [text("a", "date")] });
    const log = [];
    elements().find((el) => el.props["data-frame-info"]).props.ref.current = {
      querySelector: (selector) => ({ focus: () => log.push(`focus ${/row="([^"]*)"/.exec(selector)[1]}`), select: () => log.push("select") }),
    };
    host.render({ rows: [text("a", "date"), text("b", "exif")] });
    expect(log).toEqual([]);
    chip("frame.freeText").onClick();
    expect(calls).toEqual([["onAddText"]]);
    host.render({ rows: [text("a", "date"), text("b", "exif"), text("new", null)] });
    expect(log).toEqual(["focus new", "select"]);
    host.render({ rows: [text("a", "date"), text("b", "exif"), text("new", null, "typed"), text("c", null)] });
    expect(log).toHaveLength(2);
  });

  it("is a logo of the user's own from the ones they have, which open under it, where they can be kept", () => {
    const { calls, all, chip } = info();
    expect([chip("frame.myLogo")["aria-expanded"], all(MyLogosRow)]).toEqual([false, []]);
    chip("frame.myLogo").onClick();
    expect(chip("frame.myLogo")["aria-expanded"]).toBe(true);
    all(MyLogosRow)[0].onPlace("a logo");
    expect(calls).toEqual([["onPlaceLogo", "a logo"]]);
    chip("frame.myLogo").onClick();
    expect(all(MyLogosRow)).toEqual([]);
    can.upload = false;
    expect(info().chip("frame.myLogo")).toBeNull();
  });
});

it("has nothing of it to press while there is no picture to place it on", () => {
  expect([info({ isReady: false }), info()].map(({ host }) => [host.result.type, host.result.props.disabled])).toEqual([["fieldset", true], ["fieldset", false]]);
});
