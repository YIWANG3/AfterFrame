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
let workspace;
let deleteRejected;
function Host() {
  deleteRejected = useRejectedPhotos({ workspaceRef: { current: workspace }, pushToast });
  return null;
}
beforeEach(() => {
  pushToast.mockReset();
  choose.mockReset().mockResolvedValue("library");
  workspace = { filters: {}, collectRejected: vi.fn(async () => [row("b"), row("a")]), deleteImageAssets: vi.fn(async () => {}), deleteImageAssetsFromDisk: vi.fn(async () => ({ trashed: 2, deleted: [row("a"), row("b")] })) };
  renderToStaticMarkup(<Host />);
});

describe.each(["library", "trash"])("into the %s", (choice) => {
  beforeEach(() => { choose.mockResolvedValue(choice); });
  const deleted = () => [...workspace.deleteImageAssets.mock.calls, ...workspace.deleteImageAssetsFromDisk.mock.calls];

  it("deletes the photos it asked about", async () => {
    await deleteRejected();
    expect(deleted()).toEqual([choice === "library" ? [["b", "a"]] : [["b", "a"], ["/photos/b.jpg", "/photos/a.jpg"]]]);
  });

  it.each([["one is kept after all", [row("b")]], ["one more is rejected", [row("b"), row("a"), row("c")]], ["it is another one", [row("b"), row("c")]], ["one was moved", [row("b"), row("a", "elsewhere")]], ["none is left", []]])("deletes none if %s while it asks", async (_what, now) => {
    choose.mockImplementation(async () => { workspace.collectRejected.mockResolvedValue(now); return choice; });
    await deleteRejected();
    expect(deleted()).toEqual([]);
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message])).toEqual([["rejected.failed", "rejected.changed"]]);
  });

  it("deletes none if they can't be read again", async () => {
    choose.mockImplementation(async () => { workspace.collectRejected.mockRejectedValue(new Error("stillSearching")); return choice; });
    await deleteRejected();
    expect(deleted()).toEqual([]);
    expect(pushToast.mock.calls.map(([toast]) => toast.message)).toEqual(["stillSearching"]);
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
