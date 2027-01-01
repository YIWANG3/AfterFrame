import { beforeEach, expect, it, vi } from "vitest";
import { changeSavedStyles } from "./savedStyles";

// The main process: null where no styles are saved yet.
const main = vi.hoisted(() => ({ styles: null, inUse: false }));
vi.mock("../../../src/api", () => ({ default: {
  getAiStyles: async () => {
    if (main.inUse) throw new Error("EBUSY");
    return main.styles;
  },
  saveAiStyles: async (next) => { main.styles = next; },
} }));

const BUILT_IN = ["oil"];
const change = (make) => changeSavedStyles(make, BUILT_IN);

beforeEach(() => { Object.assign(main, { styles: ["a", "b"], inUse: false }); });

it("of two changes at once the second is made to what the first left", async () => {
  const adding = change((list) => [...list, "c"]);
  const removing = change((list) => list.filter((one) => one !== "a"));
  expect(await adding).toEqual(["a", "b", "c"]);
  expect(await removing).toEqual(["b", "c"]);
  expect(main.styles).toEqual(["b", "c"]);
});

it("styles that can't be read are not written over, and the next change is made to all of them", async () => {
  main.inUse = true;
  await expect(change((list) => [...list, "c"])).rejects.toThrow("EBUSY");
  expect(main.styles).toEqual(["a", "b"]);
  main.inUse = false;
  expect(await change((list) => [...list, "c"])).toEqual(["a", "b", "c"]);
});

it("starts from the built-in ones where none are saved yet, and from none where all were deleted", async () => {
  main.styles = null;
  expect(await change((list) => [...list, "c"])).toEqual(["oil", "c"]);
  main.styles = [];
  expect(await change((list) => [...list, "c"])).toEqual(["c"]);
});
