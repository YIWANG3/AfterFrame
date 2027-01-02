import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTurns, useTurns } from "./useTurns";

let turns;
let done; // what has been done, in order
beforeEach(() => {
  turns = createTurns();
  done = [];
});
// A change that waits until go() is called, then is made unless it was dropped.
function change(name) {
  let go;
  const wait = new Promise((resolve) => { go = resolve; });
  const result = turns.take(async (dropped) => {
    done.push(`${name} started`);
    await wait;
    if (dropped()) return "dropped";
    done.push(name);
    return name;
  });
  return { go, result };
}
const flush = () => new Promise((resolve) => { setTimeout(resolve); });

describe("turns", () => {
  it("come in the order they were asked for, one after another, whatever each waits for", async () => {
    const [first, second, third] = [change("first"), change("second"), change("third")];
    second.go();
    third.go();
    await flush();
    expect(done).toEqual(["first started"]);
    first.go();
    expect(await Promise.all([first, second, third].map((c) => c.result))).toEqual(["first", "second", "third"]);
    expect(done).toEqual(["first started", "first", "second started", "second", "third started", "third"]);
  });

  it("are taken at once where there is none before, in the same task", async () => {
    const only = change("only");
    await Promise.resolve();
    expect(done).toEqual(["only started"]);
    only.go();
    await only.result;
  });

  it("are dropped, the one under way too, and the next waits for none of them", async () => {
    const [first, second] = [change("first"), change("second")];
    await flush();
    turns.drop();
    const third = change("third");
    third.go();
    expect(await third.result).toBe("third");
    first.go();
    second.go();
    expect(await Promise.all([first.result, second.result])).toEqual(["dropped", undefined]);
    expect(done).toEqual(["first started", "third started", "third"]);
    expect(turns.isOn()).toBe(false);
    const fourth = change("fourth");
    expect(turns.isOn()).toBe(true);
    fourth.go();
    expect(await fourth.result).toBe("fourth");
  });

  it("go on after one that fails, which fails for who asked", async () => {
    const failing = turns.take(async () => { throw new Error("no"); });
    const next = change("next");
    next.go();
    await expect(failing).rejects.toThrow("no");
    expect(await next.result).toBe("next");
  });
});

describe("the turns of an owner", () => {
  let root;
  let waiting; // let go of with the owner, as a LUT's grade is
  function Host({ owner }) {
    turns = useTurns(owner);
    useLayoutEffect(() => {
      let go;
      const wait = new Promise((resolve) => { go = resolve; });
      waiting = { wait, go };
      return go;
    }, [owner]);
    return null;
  }
  const show = (owner) => act(async () => root.render(<StrictMode><Host owner={owner} /></StrictMode>));
  const ask = (name) => turns.take(async (dropped) => {
    await waiting.wait;
    if (!dropped()) done.push(name);
  });
  beforeEach(async () => {
    // Just enough of a document for a component that draws nothing.
    const on = { addEventListener: () => {}, removeEventListener: () => {} };
    const document = { ...on, nodeType: 9 };
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
    await show("photo");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("go on while it is the same", async () => {
    const first = turns;
    const asked = ask("change");
    await flush();
    await show("photo");
    waiting.go();
    await asked;
    expect([done, turns]).toEqual([["change"], first]);
  });

  it.each([["another", "next photo"], ["none", null]])("are dropped when there is %s", async (what, owner) => {
    const asked = ask("change");
    await flush();
    await show(owner);
    await asked;
    expect(done).toEqual([]);
    const next = ask("next");
    waiting.go();
    await next;
    expect(done).toEqual(["next"]);
  });
});
