import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), exportSetTargets: vi.fn() }));
vi.mock("../../api", () => ({ default: api }));

import { copyPathOf } from "./copyName";

const PNG = { id: "p", format: "png", quality: 80 };
let there; // the names that are taken in /photos
beforeEach(() => {
  there = [];
  api.has.mockReset().mockReturnValue(true);
  // The main process's (electron/exportSet.js): Finder's numbers.
  api.exportSetTargets.mockReset().mockImplementation(async ({ dir, names: [name], keepBoth }) => {
    const [, stem, ext] = name.match(/^(.*)(\.\w+)$/);
    const free = [2, 3, 4].map((n) => `${stem} ${n}${ext}`).find((one) => !there.includes(one));
    return { existing: there.includes(name) ? [`${dir}${name}`] : [], paths: [`${dir}${keepBoth ? free : name}`] };
  });
});

describe("the name Save As offers", () => {
  it("of a photo is that it is an edited one, there already or not, and nothing is looked for", async () => {
    there = ["a_edited.jpg"];
    expect(await copyPathOf("/photos/a.jpg")).toBe("/photos/a_edited.jpg");
    expect(await copyPathOf("/photos/a.jpg", { preset: PNG })).toBe("/photos/a_edited.png");
    expect(api.exportSetTargets).not.toHaveBeenCalled();
  });

  it("of an edited one says that once, and is never that one's own", async () => {
    there = ["a_edited.jpg"];
    expect(await copyPathOf("/photos/a_edited.jpg")).toBe("/photos/a_edited 2.jpg");
    there.push("a_edited 2.jpg");
    for (const name of ["a_edited.jpg", "a_edited 2.jpg"]) expect(await copyPathOf(`/photos/${name}`)).toBe("/photos/a_edited 3.jpg");
    expect(await copyPathOf("/photos/a_edited.jpg", { preset: PNG })).toBe("/photos/a_edited.png");
  });

  it("of an edit that is opened again is free, whatever its file is called", async () => {
    expect(await copyPathOf("/photos/post.jpg", { free: true })).toBe("/photos/post_edited.jpg");
    there = ["post_edited.jpg"];
    expect(await copyPathOf("/photos/post.jpg", { free: true })).toBe("/photos/post_edited 2.jpg");
  });

  // A version of the edit that was deleted in Finder, and is an undo away.
  it("is none of those it is told are no name for it, there or not", async () => {
    const not = ["/photos/post_edited.jpg", "/photos/post_edited 3.jpg"];
    const named = () => copyPathOf("/photos/post.jpg", { free: true, not });
    expect(await named()).toBe("/photos/post_edited 2.jpg");
    there = ["post_edited 2.jpg", "post_edited 4.jpg"];
    expect(await named()).toBe("/photos/post_edited 5.jpg");
  });

  it("is the plain one where no folder can be looked in: on the web, or one that can't be read", async () => {
    api.exportSetTargets.mockRejectedValue(new Error("offline"));
    expect(await copyPathOf("/photos/post.jpg", { free: true })).toBe("/photos/post_edited.jpg");
    api.has.mockReturnValue(false);
    api.exportSetTargets.mockClear();
    expect(await copyPathOf("/photos/a_edited.jpg", { free: true })).toBe("/photos/a_edited.jpg");
    expect(api.exportSetTargets).not.toHaveBeenCalled();
  });
});
