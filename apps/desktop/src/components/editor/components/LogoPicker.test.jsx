// The camera logo chooser (the artboard's panel's, Settings' too): each logo of mine in it has a
// delete button that is always there.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import LogoPicker from "./LogoPicker";

// Effects run as it renders: it reads the logos when it is shown.
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffect: (effect) => { effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { has: () => true } }));
vi.mock("../render/personalLogos", () => ({
  loadPersonalLogos: async () => [
    { id: "round", kind: "camera", brand: "canon", name: "Round", path: "/round.png", tintable: true },
    { id: "wide", kind: "camera", brand: "canon", name: "Wide", path: "/wide.png", tintable: false },
  ],
  subscribePersonalLogos: () => () => {},
  invalidatePersonalLogos: () => {},
}));

describe("the camera logo chooser", () => {
  it("shows each logo's delete button, without the pointer over it", async () => {
    const host = hookHost(LogoPicker, { title: "t", selectedId: null, onPick() {} });
    await new Promise((resolve) => { setTimeout(resolve); });
    host.render();
    const deletes = elementsOf(host.tree).filter((el) => el.props?.["data-delete-logo"]);
    expect(deletes.map((el) => el.props["data-delete-logo"])).toEqual(["round", "wide"]);
    for (const button of deletes) {
      expect(button.props.className).toMatch(/\bflex\b/);
      expect(button.props.className).not.toMatch(/\bhidden\b|group-hover/);
    }
  });
});
