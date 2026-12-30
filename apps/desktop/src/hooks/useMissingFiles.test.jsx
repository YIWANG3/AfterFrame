// Remove in the Missing view: only photos that were looked for and aren't there.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { confirm } from "../components/confirm";
import useMissingFiles from "./useMissingFiles";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.count ? `${key}:${values.count}` : key) }) }));
vi.mock("../components/confirm", () => ({ confirm: vi.fn() }));
vi.mock("../api", () => ({ default: {} }));

const pushToast = vi.fn();
let checks; // what each check of the disk says
let workspace;
let files;
function Host() {
  files = useMissingFiles({ workspaceRef: { current: workspace }, pushToast });
  return null;
}
beforeEach(() => {
  pushToast.mockReset();
  confirm.mockReset().mockResolvedValue(true);
  workspace = { collectView: vi.fn(async () => ["a", "b", "c"].map((id) => ({ asset_id: id }))), stillMissing: vi.fn(async () => checks.shift()), deleteImageAssets: vi.fn(async () => {}) };
  renderToStaticMarkup(<Host />);
});
const toasts = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);
const detail = () => confirm.mock.lastCall[0].detail;

it("removes the ones that are missing, and says so", async () => {
  checks = [{ missing: ["a", "b"], unsure: 0 }, { missing: ["a", "b"], unsure: 0 }];
  await files.remove();
  expect(workspace.stillMissing.mock.calls).toEqual([[["a", "b", "c"]], [["a", "b"]]]);
  expect(workspace.deleteImageAssets.mock.calls).toEqual([[["a", "b"]]]);
  expect([detail(), toasts()]).toEqual(["missingView.removeDetail", [["missingView.removed:2", undefined]]]);
});

it("leaves the ones there is no telling of alone, before it asks and after", async () => {
  checks = [{ missing: ["a", "b"], unsure: 1 }, { missing: ["a"], unsure: 1 }];
  await files.remove(["a", "b", "c"]);
  expect(workspace.deleteImageAssets.mock.calls).toEqual([[["a"]]]);
  expect([detail(), toasts()]).toEqual(["missingView.removeDetail missingView.unsure:1", [["missingView.removed:1", "missingView.unsure:2"]]]);
});

it.each([
  ["before it asks", [{ missing: [], unsure: 3 }], "missingView.unsure:3"],
  ["when it is answered", [{ missing: ["a", "b"], unsure: 0 }, { missing: [], unsure: 2 }], "missingView.unsure:2"],
  ["as they are back", [{ missing: ["a", "b"], unsure: 0 }, { missing: [], unsure: 0 }], "missingView.allBack:2"],
])("removes nothing with none left %s", async (_when, answers, title) => {
  checks = answers;
  await files.remove();
  expect(workspace.deleteImageAssets).not.toHaveBeenCalled();
  expect(toasts()).toEqual([[title, undefined]]);
});
