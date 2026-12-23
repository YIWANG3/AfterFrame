// What each button of the row asks for.

import { expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import EditedFrom from "./EditedFrom";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.name ? `${values.name}` : key) }) }));

const press = (id, props) => {
  const { tree } = hookHost(EditedFrom, { source: { asset_id: "original", name: "IMG_1.CR3" }, ...props });
  elementsOf(tree).find((element) => element.props["data-testid"] === id).props.onClick();
};

it("edits from the original or the file, and relinks the picture that is missing, not the photo the row names", () => {
  const onEdit = vi.fn();
  const onRelink = vi.fn();
  const state = { word: null, via: null, primary: "original", canEditOriginal: true, relinks: null };
  press("inspector-edit-original", { state, onEdit });
  press("inspector-edit-file", { state, onEdit });
  expect(onEdit.mock.calls).toEqual([[{ from: "original" }], [{ from: "file" }]]);
  press("inspector-relink-original", { state: { ...state, word: "missing", via: "repaint", primary: "relink", relinks: "repaint" }, onRelink });
  expect(onRelink.mock.calls).toEqual([["repaint"]]);
});
