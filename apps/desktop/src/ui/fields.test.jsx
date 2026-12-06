// A chip: a choice among a few. One that can't be chosen says why in its title, which it
// can only show while it still takes the pointer.

import { describe, expect, it } from "vitest";
import { Chip } from "./fields";

const chip = (props) => Chip({ children: "2048", onClick() {}, ...props });

describe("a chip", () => {
  it("is a button that is chosen or not", () => {
    const on = chip({ on: true, variant: "option" });
    expect(on.type).toBe("button");
    expect(on.props.className).toContain("bg-selected");
    expect(chip({ variant: "option" }).props.className).toContain("hover:bg-hover");
    expect(on.props.disabled).toBe(false);
  });

  it("that can't be chosen is dimmed, lights up under no pointer, and has its title", () => {
    const { props } = chip({ variant: "option", disabled: true, title: "Larger than the photo" });
    expect(props.disabled).toBe(true);
    expect(props.title).toBe("Larger than the photo");
    expect(props.className).toContain("opacity-40");
    expect(props.className).not.toContain("hover:");
    expect(props.className).not.toContain("pointer-events-none");
  });

  it("that can't be chosen but is the one chosen is shown chosen", () => {
    expect(chip({ variant: "option", on: true, disabled: true }).props.className).not.toContain("opacity-40");
  });

  it("passes on what else it is given", () => {
    const { props } = chip({ "data-export-size": "native", "aria-pressed": true });
    expect([props["data-export-size"], props["aria-pressed"]]).toEqual(["native", true]);
  });
});
