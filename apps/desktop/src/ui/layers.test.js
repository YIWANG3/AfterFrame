import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks, useContext: () => null }));

import { effectHost } from "../testing/effectHost";
import { useLayer, watchLayers } from "./layers";

const layer = (open = true) => effectHost(({ open: isOpen }) => useLayer(isOpen, { kind: "popover" }), { open });

describe("watchLayers", () => {
  it("tells whether anything has opened over the app since", () => {
    const [menu, settings] = [layer(), layer(false)];
    const hasOpened = watchLayers();
    expect(hasOpened()).toBe(false);
    menu.render({ open: false }); // the menu the command was chosen from
    expect(hasOpened()).toBe(false);
    settings.render({ open: true });
    expect(hasOpened()).toBe(true);
    settings.unmount();
    expect(hasOpened()).toBe(false);
  });
});
