// Delete from Disk: what has no Trash to go to is deleted for good only if it
// is confirmed, and still meant then.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import api from "../api";
import { confirm } from "../components/confirm";
import useAssetMutations from "./useAssetMutations";

vi.mock("../components/confirm", () => ({ confirm: vi.fn() }));
vi.mock("../api", () => ({ default: { deleteImageAssetsFromDisk: vi.fn() } }));

const ON_SHARE = ["b", "c"].map((id) => ({ assetId: id, files: [{ path: `/share/${id}.jpg`, raw: false }] }));
let mutations;
function Host() {
  mutations = useAssetMutations({ current: {
    t: (key) => key, pushToast: vi.fn(), itemsRef: { current: [] }, setItems: vi.fn(), setBrowserOffset: vi.fn(), photosDropped: vi.fn(), bumpCatalogRevision: vi.fn(),
    selectedAssetIdRef: { current: null }, takeOut: async (call) => [await call(), 0],
  } });
  return null;
}
beforeEach(() => {
  confirm.mockReset().mockResolvedValue(true);
  api.deleteImageAssetsFromDisk.mockReset().mockImplementation(async (ids, _paths, options) => (options?.permanent
    ? { deleted: ids.map((id) => ({ asset_id: id })), permanentlyDeleted: ids.length, failed: [] }
    : { deleted: [{ asset_id: "a" }], trashed: 1, failed: ON_SHARE.map(({ files: [{ path }] }) => ({ path })), trashUnsupported: ON_SHARE }));
  renderToStaticMarkup(<Host />);
});
const remove = (...options) => mutations.deleteImageAssetsFromDisk(["a", "b", "c"], [], ...options);
const forGood = () => api.deleteImageAssetsFromDisk.mock.calls.filter(([, , options]) => options?.permanent).map(([ids]) => ids);

it("asks whether they are still meant once it is confirmed, of the ones that are left", async () => {
  const stillMeant = vi.fn(async () => { expect(confirm).toHaveBeenCalledTimes(1); return true; });
  expect(await remove({ stillMeant })).toMatchObject({ permanentPhotos: 2, failed: [], cancelled: false });
  expect(stillMeant.mock.calls).toEqual([[["b", "c"]]]);
  expect(forGood()).toEqual([["b", "c"]]);
});

it.each([["says no", async () => false], ["can't say", async () => { throw new Error("busy"); }]])("deletes none for good where the library %s", async (_what, stillMeant) => {
  expect(await remove({ stillMeant })).toMatchObject({ deleted: [{ asset_id: "a" }], permanentPhotos: 0, failed: [], cancelled: true, changed: true });
  expect(forGood()).toEqual([]);
});

it("asks no more where nothing is to be asked", async () => {
  const stillMeant = vi.fn();
  confirm.mockResolvedValue(false);
  expect(await remove({ stillMeant })).toMatchObject({ cancelled: true });
  expect((await remove({ stillMeant })).changed).toBeUndefined();
  expect([stillMeant.mock.calls, forGood()]).toEqual([[], []]);
  confirm.mockResolvedValue(true);
  expect(await remove()).toMatchObject({ permanentPhotos: 2 });
});
