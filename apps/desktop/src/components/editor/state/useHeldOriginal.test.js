import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ holdOriginal: vi.fn(), releaseOriginal: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { overwriteTarget, useHeldOriginal } from "./useHeldOriginal";

const FILE = "/photos/a.jpg";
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
    expect(overwriteTarget({ asset_type: "video", image_path: "/p/a.mov" })).toBe(null);
    expect(overwriteTarget({ asset_type: "image", image_path: null, image_preview_path: "/p/a.jpg" })).toBe(null);
    expect(overwriteTarget(null)).toBe(null);
  });
});

describe.each([["", false], [" in StrictMode", true]])("useHeldOriginal%s", (_, strict) => {
  const mount = (owner = "a") => effectHost((props) => useHeldOriginal(props.owner), { owner }, { strict });
  const overwrite = (host, write = async () => "written") => host.result.overwrite(host.result.stay, FILE, write);

  it("makes one copy, before the first write, and gives it to each", async () => {
    const host = mount();
    expect(host.result.copyPath).toBe(null);
    const write = vi.fn(async () => "written");
    expect(await overwrite(host, write)).toBe("written");
    expect(api.holdOriginal).toHaveBeenCalledTimes(1);
    expect(api.holdOriginal).toHaveBeenCalledWith(FILE);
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
