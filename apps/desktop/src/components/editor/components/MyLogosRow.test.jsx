// My logos in the artboard's panel: each with a "⋯" that is always there, to rename or delete it.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import MoreMenu from "./frame/MoreMenu";
import MyLogosRow from "./MyLogosRow";

// Effects run as the row renders: it reads the logos when it is shown.
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffect: (effect) => { effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { has: () => true } }));
vi.mock("../render/personalLogos", () => ({
  loadPersonalLogos: async () => [
    { id: "sig", kind: "custom", name: "Signature", path: "/sig.png", tintable: true },
    { id: "cam", kind: "camera", brand: "canon", name: "Canon", path: "/cam.png", tintable: true },
  ],
  subscribePersonalLogos: () => () => {},
  invalidatePersonalLogos: () => {},
}));

async function shown() {
  const host = hookHost(MyLogosRow, { onPlace() {} });
  await new Promise((resolve) => { setTimeout(resolve); });
  host.render();
  return elementsOf(host.tree);
}

describe("my logos", () => {
  it("have a ⋯ each, always shown, to rename or delete one; a camera's logo is not among them", async () => {
    const elements = await shown();
    expect(elements.filter((el) => el.props?.["data-my-logo"]).map((el) => el.props["data-my-logo"])).toEqual(["sig"]);
    const menus = elements.filter((el) => el.type === MoreMenu);
    expect(menus.map((el) => el.props.data)).toEqual([{ "data-my-logo-more": "sig" }]);
    expect(menus[0].props.items.map(({ key }) => key)).toEqual(["rename", "delete"]);
    // Nothing waits for the pointer to hover.
    expect(elements.some((el) => /\bhidden\b|group-hover/.test(el.props?.className ?? ""))).toBe(false);
  });
});
