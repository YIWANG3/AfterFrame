import { beforeEach, expect, it, vi } from "vitest";
import { changeUserTemplates } from "./userTemplates";

// The main process: it answers with what it was sent last, and has it written when it can.
const main = vi.hoisted(() => ({ list: [], inUse: false, write: null }));
vi.mock("./api", () => ({ default: {
  listFrameTemplates: async () => {
    if (main.inUse) throw new Error("EBUSY");
    return [...main.list];
  },
  saveFrameTemplates: async (next) => {
    main.list = [...next];
    await main.write;
    return next;
  },
} }));

beforeEach(() => { Object.assign(main, { list: ["a", "b"], inUse: false, write: null }); });

it("of two changes at once the second is made to what the first left, and sent before that is written", async () => {
  let written;
  main.write = new Promise((resolve) => { written = resolve; });
  const adding = changeUserTemplates((list) => ["c", ...list]);
  const removing = changeUserTemplates((list) => list.filter((one) => one !== "a"));
  await vi.waitFor(() => expect(main.list).toEqual(["c", "b"]));
  written();
  expect(await adding).toEqual(["c", "a", "b"]);
  expect(await removing).toEqual(["c", "b"]);
});

it("a list that can't be read is not written over, and the next change is made", async () => {
  main.inUse = true;
  await expect(changeUserTemplates((list) => ["c", ...list])).rejects.toThrow("EBUSY");
  expect(main.list).toEqual(["a", "b"]);
  main.inUse = false;
  expect(await changeUserTemplates((list) => ["c", ...list])).toEqual(["c", "a", "b"]);
});
