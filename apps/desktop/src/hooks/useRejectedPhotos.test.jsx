// Delete Rejected Photos: what is deleted is what the question was about.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { choose } from "../components/confirm";
import useRejectedPhotos from "./useRejectedPhotos";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.count ? `${key}:${values.count}` : key) }) }));
vi.mock("../components/confirm", () => ({ choose: vi.fn() }));
vi.mock("../api", () => ({ default: { can: () => true } }));
vi.mock("../shortcuts/store", () => ({ shortcutLabel: () => "X" }));

const row = (id, folder = "photos") => ({ asset_id: id, image_path: `/${folder}/${id}.jpg` });
const pushToast = vi.fn();
let library; // the rejected photos there are
let workspace;
let deleteRejected;
function Host() {
  deleteRejected = useRejectedPhotos({ workspaceRef: { current: workspace }, pushToast });
  return null;
}
beforeEach(() => {
  pushToast.mockReset();
  choose.mockReset().mockResolvedValue("library");
  library = [row("b"), row("a")];
  workspace = { filters: {}, collectRejected: vi.fn(async () => library), stillRejected: vi.fn(async (ids) => library.filter((one) => ids.includes(one.asset_id))), deleteImageAssets: vi.fn(async () => {}), deleteImageAssetsFromDisk: vi.fn(async () => ({ trashed: 2, deleted: [row("a"), row("b")] })) };
  renderToStaticMarkup(<Host />);
});

describe.each(["library", "trash"])("into the %s", (choice) => {
  beforeEach(() => { choose.mockResolvedValue(choice); });
  const deleted = () => [...workspace.deleteImageAssets.mock.calls, ...workspace.deleteImageAssetsFromDisk.mock.calls.map((call) => call.slice(0, 2))];

  it("deletes the photos it asked about", async () => {
    await deleteRejected();
    expect(deleted()).toEqual([choice === "library" ? [["b", "a"]] : [["b", "a"], ["/photos/b.jpg", "/photos/a.jpg"]]]);
  });

  it("and not one that is rejected while it asks", async () => {
    choose.mockImplementation(async () => { library = [...library, row("c")]; return choice; });
    await deleteRejected();
    expect(deleted().map(([ids]) => ids)).toEqual([["b", "a"]]);
  });

  it.each([["one is kept after all", [row("b")]], ["it is another one", [row("b"), row("c")]], ["one was moved", [row("b"), row("a", "elsewhere")]], ["none is left", []]])("deletes none if %s while it asks", async (_what, now) => {
    choose.mockImplementation(async () => { library = now; return choice; });
    await deleteRejected();
    expect(deleted()).toEqual([]);
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message])).toEqual([["rejected.failed", "rejected.changed"]]);
  });

  it("deletes none if they can't be read again", async () => {
    workspace.stillRejected.mockRejectedValue(new Error("busy"));
    await deleteRejected();
    expect(deleted()).toEqual([]);
    expect(pushToast.mock.calls.map(([toast]) => toast.message)).toEqual(["busy"]);
  });
});

describe("where there is no Trash", () => {
  // Two of three photos are on a share: they can only be deleted for good, which is asked.
  const all = [row("a"), row("b"), row("c")];
  const refusal = { deleted: [{ asset_id: "a" }], trashed: 1, failed: [], cancelled: true };
  let then; // what is left of them when the second question is answered
  beforeEach(() => {
    library = all;
    then = all.slice(1);
    choose.mockResolvedValue("trash");
    workspace.deleteImageAssetsFromDisk = vi.fn(async (_ids, _paths, { stillMeant }) => {
      library = then;
      return (await stillMeant(["b", "c"]).catch(() => false)) ? { deleted: all, trashed: 1, permanentPhotos: 2, failed: [] } : { ...refusal, changed: true };
    });
  });
  const toasts = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);

  it("deletes for good the ones it asked about", async () => {
    await deleteRejected();
    expect(workspace.stillRejected.mock.calls).toEqual([[["a", "b", "c"]], [["b", "c"]]]);
    expect(toasts()).toEqual([["rejected.deletedMixed:1", undefined]]);
  });

  it.each([["one is kept after all", [row("b")]], ["one was moved", [row("b"), row("c", "elsewhere")]], ["none is", []]])("deletes none of them for good if %s meanwhile", async (_what, left) => {
    then = left;
    await deleteRejected();
    expect(toasts()).toEqual([["rejected.restKept", "rejected.trashed:1"]]);
  });

  it("nor if there is no telling", async () => {
    workspace.stillRejected.mockResolvedValueOnce(all).mockRejectedValue(new Error("busy"));
    await deleteRejected();
    expect(toasts()).toEqual([["rejected.restKept", "rejected.trashed:1"]]);
  });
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
