// Delete Rejected Photos: what is deleted is what the question was about.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { choose } from "../components/confirm";
import useRejectedPhotos from "./useRejectedPhotos";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.count ? `${key}:${values.count}` : key) }) }));
vi.mock("../components/confirm", () => ({ choose: vi.fn() }));
vi.mock("../api", () => ({ default: { can: () => true } }));
vi.mock("../shortcuts/store", () => ({ shortcutLabel: () => "X" }));

const row = (id, folder = "photos") => ({ asset_id: id, image_path: `/${folder}/${id}.jpg` });
const pushToast = vi.fn();
const LIBRARY = { catalogPath: "/library.afcatalog", only: "rejected" };
const REJECTED = [row("b"), row("a")];
let workspace;
let deleteRejected;
function Host() {
  deleteRejected = useRejectedPhotos({ workspaceRef: { current: workspace }, pushToast });
  return null;
}
beforeEach(() => {
  pushToast.mockReset();
  choose.mockReset().mockResolvedValue("library");
  workspace = {
    filters: {}, info: { catalogPath: LIBRARY.catalogPath }, collectRejected: vi.fn(async () => REJECTED),
    deleteImageAssets: vi.fn(async () => ({ removed: 2, kept: 0 })), deleteImageAssetsFromDisk: vi.fn(async () => ({ trashed: 2, deleted: REJECTED, changed: [] })),
  };
  renderToStaticMarkup(<Host />);
});
const toasts = () => pushToast.mock.calls.map(([toast]) => toast.title);

// (Whether each still is what it was is looked at as it goes: electron/deleteFromDisk.js.)
it.each([["library", "deleteImageAssets", "rejected.removed:2"], ["trash", "deleteImageAssetsFromDisk", "rejected.trashed:2"]])("deletes the photos it asked about, as they were, in the library it asked in (%s)", async (choice, method, title) => {
  choose.mockImplementation(async () => { workspace.info = { catalogPath: "/other.afcatalog" }; return choice; });
  await deleteRejected();
  expect(workspace[method].mock.calls).toEqual([[REJECTED, LIBRARY]]);
  expect(toasts()).toEqual([title]);
});

it("says how many went, and nothing of those that were kept after all, which the delete said", async () => {
  workspace.deleteImageAssets.mockResolvedValueOnce({ removed: 1, kept: 1 }).mockResolvedValueOnce({ removed: 0, kept: 2 });
  await deleteRejected();
  await deleteRejected();
  choose.mockResolvedValue("trash");
  workspace.deleteImageAssetsFromDisk.mockResolvedValueOnce({ trashed: 1, changed: ["b"] }).mockResolvedValueOnce({ trashed: 0, changed: ["a", "b"] }).mockResolvedValueOnce({ permanentPhotos: 1, changed: ["a"] });
  for (let turn = 0; turn < 3; turn += 1) await deleteRejected();
  expect(toasts()).toEqual(["rejected.removed:1", "rejected.trashed:1", "rejected.deletedPermanently:1"]);
});

it("asks nothing more once it is cancelled, and says it where the flag filter hides them", async () => {
  choose.mockResolvedValue(null);
  for (const [filters, message] of [[{}, "rejected.msg:2"], [{ flag: "pick" }, "rejected.msgHidden:2"], [{ flag: ["pick", "reject"] }, "rejected.msg:2"], [{ flag: "reject", exclude: ["flag"] }, "rejected.msgHidden:2"]]) {
    workspace.filters = filters;
    await deleteRejected();
    expect(choose.mock.lastCall[0].message).toBe(message);
  }
  expect(workspace.collectRejected).toHaveBeenCalledTimes(4);
  expect(pushToast).not.toHaveBeenCalled();
});
