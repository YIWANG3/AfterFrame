// What is deleted is what somebody was asked about: the photos as they were,
// in the library it was; and for good only once that is confirmed too.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import { confirm } from "../components/confirm";
import useAssetMutations from "./useAssetMutations";

vi.mock("../components/confirm", () => ({ confirm: vi.fn() }));
vi.mock("../api", () => ({ default: { deleteImageAssets: vi.fn(), deleteImageAssetsFromDisk: vi.fn() } }));

const PHOTOS = [{ asset_id: "a", image_path: "/a.jpg", pair_raw_path: "/a.dng" }, { asset_id: "b", image_path: "/share/b.jpg", pair_raw_path: null }, { asset_id: "c", image_path: "/share/c.jpg" }];
const FILES = { a: ["/a.jpg", "/a.dng"], b: ["/share/b.jpg"], c: ["/share/c.jpg"] };
const LIBRARY = { catalogPath: "/library.afcatalog" };
const ON_SHARE = ["b", "c"].map((id) => ({ assetId: id, files: [{ path: `/share/${id}.jpg`, raw: false }] }));
const rows = (...ids) => ids.map((id) => ({ asset_id: id }));
let bridge;
let mutations;
function Host() {
  mutations = useAssetMutations({ current: bridge });
  return null;
}
beforeEach(() => {
  confirm.mockReset().mockResolvedValue(true);
  bridge = {
    t: (key, values) => (values?.count ? `${key}:${values.count}` : key), pushToast: vi.fn(), itemsRef: { current: rows("a", "b", "c") }, setItems: vi.fn((next) => { bridge.itemsRef.current = next(bridge.itemsRef.current); }),
    setBrowserOffset: vi.fn(), photosDropped: vi.fn(), bumpCatalogRevision: vi.fn(), refreshBrowse: vi.fn(), missingChecked: vi.fn(), selectedAssetIdRef: { current: null }, takeOut: async (call) => [await call(), 0],
  };
  renderToStaticMarkup(<Host />);
});
const grid = () => bridge.itemsRef.current.map((item) => item.asset_id);
const toasts = () => bridge.pushToast.mock.calls.map(([toast]) => toast.title);

describe("from the library", () => {
  it.each([[undefined], ["rejected"]])("says what each photo was, and keeps the ones that are another now (only %s)", async (only) => {
    api.deleteImageAssets.mockResolvedValueOnce({ removed: rows("a", "c"), kept: ["b"] });
    expect(await mutations.deleteImageAssets(PHOTOS, { ...LIBRARY, only })).toEqual({ removed: 2, kept: 1, unsure: 0 });
    expect(api.deleteImageAssets).toHaveBeenLastCalledWith({ assetIds: ["a", "b", "c"], files: FILES, ...LIBRARY, only });
    expect([grid(), toasts(), bridge.refreshBrowse.mock.calls]).toEqual([["b"], ["deleteChanged:1"], [[["b"]]]]);
  });

  it("drops one that had left it already", async () => {
    api.deleteImageAssets.mockResolvedValueOnce({ removed: rows("a", "b"), kept: [] });
    expect(await mutations.deleteImageAssets(PHOTOS, LIBRARY)).toEqual({ removed: 3, kept: 0, unsure: 0 });
    expect([grid(), toasts()]).toEqual([[], []]);
  });

  it("leaves it to the Missing view to say which have a file, and reads it again", async () => {
    api.deleteImageAssets.mockResolvedValueOnce({ removed: rows("a"), kept: ["b", "c"], unsure: ["c"] });
    expect(await mutations.deleteImageAssets(PHOTOS, { ...LIBRARY, only: "missing" })).toEqual({ removed: 1, kept: 2, unsure: 1 });
    expect([grid(), toasts(), bridge.missingChecked.mock.calls.length]).toEqual([["b", "c"], [], 1]);
  });
});

describe("from the disk", () => {
  const first = { deleted: rows("a"), trashed: 2, failed: ON_SHARE.map(({ files: [{ path }] }) => ({ path })), offline: [], changed: [], trashUnsupported: ON_SHARE };
  const forGood = () => api.deleteImageAssetsFromDisk.mock.calls.map(([asked]) => asked).filter((asked) => asked.permanent);
  const remove = () => mutations.deleteImageAssetsFromDisk(PHOTOS, { ...LIBRARY, only: "rejected" });
  beforeEach(() => {
    api.deleteImageAssetsFromDisk.mockReset().mockImplementation(async ({ assetIds, permanent }) => (permanent ? { deleted: rows(...assetIds), permanentlyDeleted: assetIds.length, failed: [], changed: [] } : first));
  });

  it("asks before any goes for good, and says once more what it was about", async () => {
    expect(await remove()).toMatchObject({ permanentPhotos: 2, failed: [], cancelled: false });
    expect(api.deleteImageAssetsFromDisk.mock.calls[0]).toEqual([{ assetIds: ["a", "b", "c"], files: FILES, ...LIBRARY, only: "rejected" }]);
    expect(forGood()).toEqual([{ assetIds: ["b", "c"], files: { b: FILES.b, c: FILES.c }, ...LIBRARY, only: "rejected", permanent: true }]);
    expect([grid(), toasts()]).toEqual([[], []]);
  });

  it("deletes none for good unless it is confirmed", async () => {
    confirm.mockResolvedValue(false);
    expect(await remove()).toMatchObject({ deleted: rows("a"), permanentPhotos: 0, failed: [], cancelled: true });
    expect([forGood(), grid()]).toEqual([[], ["b", "c"]]);
  });

  it("says which are kept as they changed, each time", async () => {
    api.deleteImageAssetsFromDisk.mockImplementation(async ({ permanent }) => (permanent
      ? { deleted: rows("c"), permanentlyDeleted: 1, failed: [], changed: ["b"] }
      : { ...first, deleted: [], trashed: 0, changed: ["a"] }));
    expect(await remove()).toMatchObject({ permanentPhotos: 1, changed: ["a", "b"] });
    expect([grid(), toasts()]).toEqual([["a", "b"], ["deleteChanged:1", "deleteChanged:1"]]);
  });
});
