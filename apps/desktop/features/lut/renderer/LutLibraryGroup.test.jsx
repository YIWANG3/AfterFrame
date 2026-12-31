// The LUT folders in Settings, while the disk is slow: two reads of them under way at once.

import { expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../src/testing/hookHost";
import LutLibraryGroup from "./LutLibraryGroup";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const main = vi.hoisted(() => ({ removed: null, reads: [] }));
vi.mock("../../../src/api", () => ({
  default: {
    addLutFolder: async () => ({ ok: true, folder: "/new" }),
    removeLutFolder: async () => main.removed,
    listLuts: () => new Promise((resolve, reject) => { main.reads.push({ resolve, reject }); }),
  },
}));

const answer = (...paths) => ({ library: { count: 0, bytes: 0 }, folders: paths.map((path) => ({ path, available: false, count: 0 })) });
const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const shown = (host) => elementsOf(host.render()).map((el) => el.key).filter(Boolean);
const alerts = (host) => elementsOf(host.render()).filter((el) => el.props.role === "alert").length;
const press = (host, label) => {
  const says = (el) => [el.props.children].flat().includes(label);
  void elementsOf(host.render()).find((el) => el.props.onClick && elementsOf(el).some(says)).props.onClick();
  return settled();
};

async function locatedTwice() {
  main.reads = [];
  main.removed = { ok: true };
  const host = hookHost(LutLibraryGroup, {});
  await press(host, "settings.addFolder");
  main.reads.pop().resolve(answer("/old"));
  await settled();
  expect(shown(host)).toEqual(["/old"]);

  main.removed = { error: "not_saved" };
  await press(host, "settings.relocateFolder");
  expect(alerts(host)).toBe(1);
  main.removed = { ok: true };
  await press(host, "settings.relocateFolder");
  expect(alerts(host)).toBe(0);
  expect(main.reads).toHaveLength(2);
  return host;
}

it("shows what the last read found, not one from before that took longer", async () => {
  const host = await locatedTwice();
  main.reads[1].resolve(answer("/new"));
  await settled();
  expect(shown(host)).toEqual(["/new"]);
  main.reads[0].resolve(answer("/new", "/old"));
  await settled();
  expect(shown(host)).toEqual(["/new"]);
});

it("nor does one from before that failed take it away", async () => {
  const host = await locatedTwice();
  main.reads[1].resolve(answer("/new"));
  await settled();
  main.reads[0].reject(new Error("the drive is gone"));
  await settled();
  expect(shown(host)).toEqual(["/new"]);
});
