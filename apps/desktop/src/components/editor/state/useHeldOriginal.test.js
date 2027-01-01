import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ holdOriginal: vi.fn(), releaseOriginal: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { whenOverwritten } from "../../../utils/replacedFiles";
import { OverwriteRefused } from "../overwriteRefused";
import { UNEDITED } from "./savedOutput";
import { overwriteTarget, useHeldOriginal } from "./useHeldOriginal";

const FILE = "/photos/a.jpg";
const VERSION = "a.jpg as it was loaded";
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

beforeEach(() => {
  let count = 0;
  api.holdOriginal.mockReset().mockImplementation(async (file) => {
    count += 1;
    return { id: String(count), path: `/held/${count}${file.slice(file.lastIndexOf("/"))}` };
  });
  api.releaseOriginal.mockReset().mockResolvedValue(undefined);
});

describe("overwriteTarget", () => {
  it("is a photo in a format an edit is saved in", () => {
    for (const name of ["a.jpg", "a.JPEG", "a.png", "a.webp"]) {
      expect(overwriteTarget({ asset_type: "image", image_path: `/p/${name}` })).toBe(`/p/${name}`);
    }
    for (const name of ["a.heic", "a.tif", "a.avif", "a.gif", "a"]) {
      expect(overwriteTarget({ asset_type: "image", image_path: `/p/${name}` })).toBe(null);
    }
  });

  it("is never a RAW or a video, nor a preview standing in for a missing file", () => {
    expect(overwriteTarget({ asset_type: "raw", image_path: "/p/a.cr3" })).toBe(null);
    expect(overwriteTarget({ asset_type: "raw", image_path: "/p/a.jpg" })).toBe(null);
    expect(overwriteTarget({ asset_type: "audio", image_path: "/p/cover.jpg" })).toBe(null);
    expect(overwriteTarget({ asset_type: "video", image_path: "/p/a.mov" })).toBe(null);
    expect(overwriteTarget({ asset_type: "image", image_path: null, image_preview_path: "/p/a.jpg" })).toBe(null);
    expect(overwriteTarget(null)).toBe(null);
  });
});

describe.each([["", false], [" in StrictMode", true]])("useHeldOriginal%s", (_, strict) => {
  const mount = (owner = "a") => effectHost((props) => useHeldOriginal(props.owner), { owner }, { strict });
  const overwrite = (host, write = async () => "written") => host.result.overwrite(host.result.stay, FILE, VERSION, write);

  it("makes one copy, before the first write, and gives it to each", async () => {
    const host = mount();
    expect(host.result.copyPath).toBe(null);
    const write = vi.fn(async () => "written");
    expect(await overwrite(host, write)).toBe("written");
    expect(api.holdOriginal).toHaveBeenCalledTimes(1);
    expect(api.holdOriginal).toHaveBeenCalledWith(FILE, VERSION);
    expect(host.result.copyPath).toBe("/held/1/a.jpg");
    await overwrite(host, write);
    expect(api.holdOriginal).toHaveBeenCalledTimes(1);
    expect(write.mock.calls).toEqual([[{ id: "1", path: "/held/1/a.jpg" }], [{ id: "1", path: "/held/1/a.jpg" }]]);
    expect(api.releaseOriginal).not.toHaveBeenCalled();
  });

  it("reads the copy while the photo is being written, not only after", async () => {
    const host = mount();
    let finish;
    const writing = overwrite(host, () => new Promise((resolve) => { finish = resolve; }));
    await settled();
    expect(host.result.copyPath).toBe("/held/1/a.jpg");
    finish();
    await writing;
  });

  it("lets go of the copy with the photo, and the next photo has none", async () => {
    const host = mount();
    const { stay } = host.result;
    await overwrite(host);
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
    expect(host.result.copyPath).toBe(null);
    expect(host.result.isOpen(stay)).toBe(false);
    host.render({ owner: "a" });
    expect(host.result.stay).not.toBe(stay);
    expect(host.result.copyPath).toBe(null);
    await overwrite(host);
    expect(host.result.copyPath).toBe("/held/2/a.jpg");
    host.unmount();
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"], ["2"]]);
  });

  it("has the same stay again when another photo was open meanwhile, and its copy", async () => {
    const host = mount();
    const { stay } = host.result;
    await overwrite(host);
    expect(host.result.copyNow()).toEqual({ path: "/held/1/a.jpg", version: VERSION });
    host.render({ owner: "b" });
    await settled();
    expect([host.result.stay === stay, host.result.copyPath, host.result.copyNow()]).toEqual([false, null, null]);
    host.render({ owner: "a" });
    await settled();
    expect([host.result.stay === stay, host.result.copyPath, api.releaseOriginal.mock.calls.length]).toEqual([true, "/held/1/a.jpg", 0]);
    host.render({ owner: "b" });
    await overwrite(host);
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal.mock.calls.toSorted()).toEqual([["1"], ["2"]]);
  });

  it("has another stay of a photo that is forgotten, and lets go of its copy", async () => {
    const host = mount();
    const { stay } = host.result;
    await overwrite(host);
    host.render({ owner: "b" });
    host.result.forget("a");
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
    host.render({ owner: "a" });
    expect([host.result.stay === stay, host.result.copyPath]).toEqual([false, null]);
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal).toHaveBeenCalledTimes(1);
  });

  it("has nothing to let go of where nothing was overwritten", async () => {
    const host = mount();
    host.render({ owner: "b" });
    host.unmount();
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
  });

  it("keeps the copy until a write that was going on when the editor closed is over", async () => {
    const host = mount();
    let finish;
    const writing = overwrite(host, () => new Promise((resolve) => { finish = resolve; }));
    await settled();
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    finish();
    await writing;
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });

  it("keeps the copy for a Save As and a split export that were going on when the editor closed", async () => {
    const host = mount();
    await overwrite(host);
    const ends = [];
    const [first, second] = [0, 1].map(() => host.result.using(new Promise((resolve, reject) => { ends.push({ resolve, reject }); })));
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    ends[0].resolve("saved");
    expect(await first).toBe("saved");
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    ends[1].reject(new Error("disk full"));
    await expect(second).rejects.toThrow("disk full");
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });

  it("makes no copy of a photo it was refused, and says why", async () => {
    const host = mount();
    api.holdOriginal.mockResolvedValueOnce({ refused: "changed" });
    const write = vi.fn();
    const error = await overwrite(host, write).catch((err) => err);
    expect(error).toBeInstanceOf(OverwriteRefused);
    expect(error.reason).toBe("changed");
    expect(write).not.toHaveBeenCalled();
    expect(host.result.copyPath).toBe(null);
    await overwrite(host); // asked again, not taken for held
    expect(api.holdOriginal).toHaveBeenCalledTimes(2);
  });

  it("of a photo starts with a file nothing is edited in, of a saved edit with one that is not known until it is told", () => {
    expect(mount().result.stay).toMatchObject({ written: UNEDITED, replaced: false });
    const host = effectHost(({ owner, ...options }) => useHeldOriginal(owner, options), { owner: "a", reopens: true }, { strict });
    expect(host.result.stay).toMatchObject({ written: undefined, replaced: false });
    const [{ stay }, { renders }] = [host.result, host];
    host.result.holds(stay, null);
    expect(host.renders).toBeGreaterThan(renders); // what is shown of it goes by that
    expect([host.result.stay, host.result.stay.written]).toEqual([stay, null]);
    // The next opening of the same file knows nothing again.
    host.render({ owner: "a again" });
    expect(host.result.stay.written).toBe(undefined);
    host.render({ owner: "b", reopens: false });
    expect(host.result.stay.written).toBe(UNEDITED);
  });

  it("lets others know when the file is being overwritten, until the last of it", async () => {
    const host = mount();
    let finish;
    const first = overwrite(host, () => new Promise((resolve) => { finish = resolve; }));
    let seen = "";
    void whenOverwritten(FILE).then(() => { seen = "over"; });
    await whenOverwritten("/photos/b.jpg"); // another file: now
    await settled();
    expect(seen).toBe("");
    finish();
    await first;
    await settled();
    expect(seen).toBe("over");
    await expect(overwrite(host, async () => { throw new Error("locked"); })).rejects.toThrow("locked");
    await whenOverwritten(FILE); // one that failed is over too
  });

  it("lets go of a copy that was still being made when the editor closed", async () => {
    const host = mount();
    let made;
    api.holdOriginal.mockReturnValueOnce(new Promise((resolve) => { made = resolve; }));
    const writing = overwrite(host);
    host.render({ owner: null });
    made({ id: "7", path: "/held/7/a.jpg" });
    expect(await writing).toBe("written"); // what was asked for is done
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["7"]]);
    expect(host.result.copyPath).toBe(null);
  });

  it("after a failed write keeps the copy for the next one, and after a failed copy makes it again", async () => {
    const host = mount();
    api.holdOriginal.mockRejectedValueOnce(new Error("disk full"));
    await expect(overwrite(host)).rejects.toThrow("disk full");
    expect(host.result.copyPath).toBe(null);
    await expect(overwrite(host, async () => { throw new Error("locked"); })).rejects.toThrow("locked");
    expect(host.result.copyPath).toBe("/held/1/a.jpg");
    await overwrite(host);
    expect(api.holdOriginal).toHaveBeenCalledTimes(2);
    host.unmount();
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });
});
