import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ asked: [], answers: [], isAsking: false, onClosing: null, has: true }));
const api = vi.hoisted(() => ({ has: vi.fn(), holdClosing: vi.fn(), answerClosing: vi.fn(), onClosing: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../../../ui", () => ({ Spinner: "spinner" }));
vi.mock("../../confirm", () => ({
  isAsking: () => env.isAsking,
  choose: (question) => {
    env.asked.push([question.title, ...question.choices.map(({ id }) => id)]);
    return Promise.race([question.until?.then(() => null), new Promise((resolve) => { env.answers.push(resolve); })].filter(Boolean));
  },
}));

import { effectHost } from "../../../testing/effectHost";
import { areEditsAtStake, editsSettled, isEditKept, isLibraryOnItsWay, leaveEdits, whyNotKept, withoutEditor } from "../openEdits";
import { until } from "./until";
import { useLeaving } from "./useLeaving";

const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const edit = (name, isOpen = false) => ({ owner: name, output: { image_path: `/p/${name}.jpg` }, isOpen });

let busy;
let failed;
let left;
let options;
beforeEach(() => {
  Object.assign(env, { asked: [], answers: [], isAsking: false, onClosing: null });
  api.has.mockReset().mockReturnValue(true);
  api.holdClosing.mockReset();
  api.answerClosing.mockReset();
  api.onClosing.mockReset().mockImplementation((listener) => {
    env.onClosing = listener;
    return () => { env.onClosing = null; };
  });
  busy = false;
  failed = 0;
  left = [];
  options = {
    open: true, unsaved: () => left, keeps: (owner) => owner === "a", writing: [{ isBusy: () => busy, failures: () => failed, letGo: vi.fn() }], isChoosing: false,
    isBegun: () => false, isTurnOn: () => false,
    isIdle: () => true, settle: vi.fn(), inTurn: vi.fn(async (task) => task()), saveAs: vi.fn(async () => {}), onShow: vi.fn(), close: vi.fn(), whyNot: vi.fn(async () => "changed"),
    t: (key, { name, count } = {}) => `${key.split(".").at(-1)}${name ? ` ${name}` : ""}${count ? ` ${count}` : ""}`,
  };
});
let host = null;
const mount = (patch) => { host = effectHost(useLeaving, { ...options, ...patch }); return host; };
afterEach(() => host?.unmount());
const pick = async (id) => {
  env.answers.shift()(id);
  await settled();
};

describe("what is asked", () => {
  it("is nothing where every edit is in a file, or the editor is closed", async () => {
    const host = mount();
    expect([await leaveEdits(), areEditsAtStake()]).toEqual([true, false]);
    left = [edit("a", true)];
    expect(areEditsAtStake()).toBe(true);
    host.render({ open: false });
    expect([await leaveEdits(), areEditsAtStake(), isEditKept("a")]).toEqual([true, false, false]);
    expect(env.asked).toEqual([]);
  });

  it.each([
    ["discard", true],
    [null, false],
  ])("is about the one that is open: %s", async (id, may) => {
    left = [edit("a", true)];
    mount();
    const answer = leaveEdits();
    await settled();
    expect(options.settle).toHaveBeenCalled(); // a number still typed is part of it
    expect(env.asked).toEqual([["one a.jpg", "save", "discard"]]);
    await pick(id);
    expect([await answer, options.saveAs.mock.calls.length, options.close.mock.calls.length]).toEqual([may, 0, may ? 1 : 0]);
  });

  it.each([
    ["saved", true],
    ["cancelled or failed", false],
  ])("saves it from there: %s", async (how, may) => {
    left = [edit("a", true)];
    options.saveAs = vi.fn(async () => { if (may) left = []; });
    mount();
    const answer = leaveEdits();
    await settled();
    await pick("save");
    expect(await answer).toBe(may);
  });

  it.each([["is written", true], ["fails", false]])("waits for an export that was begun beside that save: it %s", async (how, may) => {
    left = [edit("a", true)];
    options.saveAs = vi.fn(async () => {
      left = [];
      busy = true;
    });
    mount();
    const over = vi.fn();
    const answer = leaveEdits();
    void answer.then(over);
    await settled();
    await pick("save");
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    expect(over).not.toHaveBeenCalled();
    if (!may) failed = 1;
    busy = false;
    expect(await answer).toBe(may);
  });

  it("does not wait for a save that never ends where the user does not", async () => {
    busy = true;
    left = [edit("a", true)];
    mount();
    const answer = leaveEdits();
    await until(() => env.asked.length === 1);
    expect(env.asked[0]).toEqual(["saving 1", "go"]);
    expect(options.writing[0].letGo).not.toHaveBeenCalled();
    await pick("go");
    expect(options.writing[0].letGo).toHaveBeenCalledTimes(1);
    expect(env.asked[1]).toEqual(["one a.jpg", "discard"]); // a save would wait for that one
    await pick("discard");
    expect(await answer).toBe(true);
  });

  it("nor for the one it began itself, before or after the system's dialog, which nothing is put over", async () => {
    left = [edit("a", true)];
    options.saveAs = vi.fn(() => new Promise(() => { busy = true; }));
    const host = mount();
    const answer = leaveEdits();
    await settled();
    await pick("save");
    await until(() => env.asked.length === 2); // a name for it is looked for
    expect(env.asked[1]).toEqual(["saving 1", "go"]);
    host.render({ isChoosing: true });
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    expect(env.asked.length).toBe(2);
    host.render({ isChoosing: false });
    await until(() => env.asked.length === 3);
    expect(env.asked[2]).toEqual(["saving 1", "go"]);
    env.answers.at(-1)("go");
    await settled();
    expect(env.asked[3]).toEqual(["one a.jpg", "discard"]);
    env.answers.at(-1)("discard");
    expect(await answer).toBe(true);
  });

  it("lets a question of the save's own take its place, and waits on after that", async () => {
    busy = true;
    mount();
    const answer = leaveEdits();
    await until(() => env.asked.length === 1);
    env.isAsking = true; // Overwrite?
    await pick(null);
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    expect(env.asked.length).toBe(1);
    env.isAsking = false;
    await until(() => env.asked.length === 2);
    busy = false;
    expect(await answer).toBe(true);
  });

  it("leads to another one, and the editor stays", async () => {
    left = [edit("a"), edit("b", true)];
    mount();
    const answer = leaveEdits();
    await settled();
    expect(env.asked).toEqual([["many 2", "show", "discard"]]);
    await pick("show");
    expect([await answer, options.onShow.mock.calls]).toEqual([false, [[["a"]]]]);
    left = [edit("a")];
    void leaveEdits();
    await settled();
    expect(env.asked.at(-1)).toEqual(["one a.jpg", "show", "discard"]);
  });

  it("is about a template too that was picked and waits for its logo, but not for long", async () => {
    let hasCome;
    mount({ inTurn: () => new Promise((resolve) => { hasCome = resolve; }) });
    const answer = leaveEdits();
    await settled();
    expect(env.asked).toEqual([]);
    left = [edit("a", true)];
    hasCome();
    await settled();
    expect(env.asked).toEqual([["one a.jpg", "save", "discard"]]);
    await pick("discard");
    expect(await answer).toBe(true);
    void leaveEdits(); // it does not come
    await vi.waitFor(() => expect(env.asked.length).toBe(2), { timeout: 3000 });
  });

  it("is one question, however many ask", async () => {
    left = [edit("a", true)];
    mount();
    const answers = [leaveEdits(), leaveEdits()];
    await settled();
    expect(env.asked.length).toBe(1);
    await pick("discard");
    expect(await Promise.all(answers)).toEqual([true, true]);
  });

  it("is not put in the place of a question that is open, nor over the system's dialog", async () => {
    const host = mount();
    env.isAsking = true;
    expect(await leaveEdits()).toBe(true); // nothing to lose
    left = [edit("a", true)];
    expect(await leaveEdits()).toBe(false);
    env.isAsking = false;
    host.render({ isChoosing: true });
    expect(await leaveEdits()).toBe(false);
    expect(env.asked).toEqual([]);
  });
});

describe("what is being written", () => {
  it("is waited for, without a word where it is soon over", async () => {
    busy = true;
    mount();
    const answer = leaveEdits();
    await settled();
    busy = false;
    expect(await answer).toBe(true);
    expect(env.asked).toEqual([]);
  });

  it("is waited for behind a question that goes by itself, and then the rest is asked", async () => {
    busy = true;
    left = [edit("a", true)];
    mount();
    const answer = leaveEdits();
    await vi.waitFor(() => expect(env.asked).toEqual([["saving 1", "go"]]));
    busy = false;
    left = [edit("b", true)];
    await vi.waitFor(() => expect(env.asked.at(-1)).toEqual(["one b.jpg", "save", "discard"]));
    env.answers.at(-1)("discard");
    expect(await answer).toBe(true);
  });

  it("need not be waited for: the editor stays", async () => {
    busy = true;
    mount();
    const answer = leaveEdits();
    await vi.waitFor(() => expect(env.asked.length).toBe(1));
    await pick(null);
    expect(await answer).toBe(false);
    busy = false;
  });

  it("keeps the editor where it failed, with nothing more asked", async () => {
    busy = true;
    left = [edit("a", true)];
    mount();
    const answer = leaveEdits();
    await settled();
    failed += 1;
    busy = false;
    expect(await answer).toBe(false);
    expect(env.asked).toEqual([]);
  });
});

describe("another photo", () => {
  it("waits for the one that is open: a save, a drag, a template on its way", async () => {
    busy = true;
    let isIdle = false;
    const order = [];
    mount({ isIdle: () => isIdle, inTurn: async (task) => { order.push("turn"); await task(); }, settle: () => order.push("step") });
    const ready = editsSettled().then(() => order.push("ready"));
    await settled();
    busy = false;
    await settled();
    expect(order).toEqual([]);
    isIdle = true;
    await ready;
    expect(order).toEqual(["turn", "step", "ready"]);
  });

  it("waits for the question too", async () => {
    left = [edit("a", true)];
    mount();
    const answer = leaveEdits();
    await settled();
    let isReady = false;
    const ready = editsSettled().then(() => { isReady = true; });
    await settled();
    expect(isReady).toBe(false);
    await pick(null);
    await ready;
    expect(await answer).toBe(false);
  });

  it("waits again for what was begun while it waited", async () => {
    let turns = 0;
    mount({
      inTurn: async () => {
        turns += 1;
        if (turns === 1) busy = true;
      },
    });
    let isReady = false;
    const ready = editsSettled().then(() => { isReady = true; });
    await settled();
    expect([isReady, options.settle.mock.calls.length]).toEqual([false, 0]);
    busy = false;
    await ready;
    expect([turns, options.settle.mock.calls.length]).toEqual([2, 1]);
  });

  it("is not waited for any more once it is not wanted", async () => {
    busy = true;
    mount();
    let isWanted = true;
    const ready = editsSettled(() => isWanted);
    await settled();
    isWanted = false;
    await ready;
    expect(options.settle).not.toHaveBeenCalled();
  });

  it("is known to be kept, and why it can't go on", async () => {
    mount();
    expect(["a", "b"].map(isEditKept)).toEqual([true, false]);
    expect([await whyNotKept("a", "/p/a.jpg"), options.whyNot.mock.calls]).toEqual(["changed", [["a", "/p/a.jpg"]]]);
  });
});

describe("the window", () => {
  it("is held while the editor is open, and has the answer", async () => {
    const host = mount();
    expect(api.holdClosing.mock.calls).toEqual([[true, false]]);
    left = [edit("a", true)];
    host.render();
    host.render();
    expect(api.holdClosing.mock.calls.slice(1)).toEqual([[true, true]]);
    busy = true;
    left = [];
    host.render();
    busy = false;
    host.render();
    expect(api.holdClosing.mock.calls.slice(2)).toEqual([[true, false]]);
    left = [edit("a", true)];
    env.onClosing();
    await settled();
    await pick("discard");
    expect(api.answerClosing.mock.calls).toEqual([[true]]);
    host.render({ open: false });
    expect([api.holdClosing.mock.calls.at(-1), env.onClosing]).toEqual([[false], null]);
    left = [];
    host.render({ open: true });
    expect(api.holdClosing.mock.calls.at(-1)).toEqual([true, false]);
  });

  it("is told what there is to lose, also where nothing is drawn for it, until the editor is closed", async () => {
    let isBegun = false;
    const host = mount({ isBegun: () => isBegun });
    const told = () => api.holdClosing.mock.calls.at(-1);
    expect(told()).toEqual([true, false]);
    isBegun = true; // words typed in
    await vi.waitFor(() => expect(told()).toEqual([true, true]));
    isBegun = false;
    await vi.waitFor(() => expect(told()).toEqual([true, false]));
    host.render({ isTurnOn: () => true });
    expect(told()).toEqual([true, true]);
    host.render({ open: false });
    left = [edit("a", true)];
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect([told(), api.holdClosing.mock.calls.length]).toEqual([[false], 5]);
  });

  it("has an answer also where the question fails, and is asked anew after that", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    left = [edit("a", true)];
    options.saveAs = vi.fn(async () => { throw new Error("no dialog"); });
    mount();
    env.onClosing();
    await settled();
    await pick("save");
    await settled();
    expect([api.answerClosing.mock.calls, log.mock.calls.length]).toEqual([[[false]], 1]);
    env.onClosing();
    await settled();
    await pick("discard");
    expect(api.answerClosing.mock.calls.at(-1)).toEqual([true]);
    log.mockRestore();
  });

  it("is the browser's own question on the web", () => {
    api.has.mockReturnValue(false);
    const listeners = new Map();
    vi.stubGlobal("window", { addEventListener: (name, run) => listeners.set(name, run), removeEventListener: (name) => listeners.delete(name) });
    const host = mount();
    const event = { preventDefault: vi.fn() };
    listeners.get("beforeunload")(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    left = [edit("a", true)];
    listeners.get("beforeunload")(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    host.render({ open: false });
    expect(listeners.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

it("no photo is to be opened while another library is on its way, however that ends", async () => {
  const ends = [];
  const opening = (how) => withoutEditor(() => new Promise((...both) => { ends.push(both[how]); }));
  const [first, second] = [opening(0), opening(1)];
  expect(isLibraryOnItsWay()).toBe(true);
  ends[0]("opened");
  expect([await first, isLibraryOnItsWay()]).toEqual(["opened", true]);
  ends[1](new Error("busy"));
  await expect(second).rejects.toThrow("busy");
  expect(isLibraryOnItsWay()).toBe(false);
});
