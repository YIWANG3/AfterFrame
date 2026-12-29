// What stands under a button of the lightbox while the pointer rests on it: what it does and its
// key. It is only seen: the button has the name, and no title of the system's beside it.

import { describe, expect, it, vi } from "vitest";
import { elementsOf } from "../../testing/hookHost";
import Slideshow from "./Slideshow";
import Tip from "./Tip";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

describe("a button's tip", () => {
  it("is what it does, with its key where it has one, and is not read out", () => {
    const [tip, key, ...more] = elementsOf(Tip({ label: "Rotate", shortcut: "R" }));
    expect([tip.props["aria-hidden"], tip.props.children[0], key.type, key.props.children, more]).toEqual(["true", "Rotate", "kbd", "R", []]);
    expect(elementsOf(Tip({ label: "Rotate" })).map((el) => el.type)).toEqual(["span"]);
  });

  it("says of the slideshow's buttons what their names do, with no title beside it", () => {
    const buttons = (show) => elementsOf(Slideshow({ show, onStart() {}, onClose() {} })).filter((el) => el.type === "button").map(({ props }) => {
      const tips = elementsOf(props.children).filter((el) => el.type === Tip).map((el) => el.props.label);
      expect([tips, props.title]).toEqual([[props["aria-label"]], undefined]);
      return props["aria-label"];
    });
    expect([null, "playing", "paused", "ended"].map((state) => buttons(state && { state, toggle() {} }))).toEqual([
      ["slideshow.start"], ["slideshow.stop", "slideshow.pause"], ["slideshow.stop", "slideshow.resume"], ["slideshow.stop", "slideshow.replay"],
    ]);
  });
});
