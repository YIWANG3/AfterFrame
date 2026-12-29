// A width for each of the four sides: linked they are one, and widths that differ come unlinked.

import { describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../../testing/effectHost";
import { elementsOf } from "../../../../testing/hookHost";
import { NumberInput } from "../../../../ui";
import EdgeInputs from "./EdgeInputs";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/effectHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const all = (width) => ({ top: width, right: width, bottom: width, left: width });

// The fields over widths that change as the panel's do, unless `held`.
function edges(values, { held = false, ...props } = {}) {
  const changes = [];
  const onCommit = vi.fn();
  const host = effectHost(EdgeInputs, {
    label: "Margins", values, onCommit,
    onChange: (patch) => {
      changes.push(patch);
      if (!held) host.render({ values: { ...host.props.values, ...patch } });
    }, ...props,
  });
  const elements = () => elementsOf(host.result);
  const field = (side) => elements().find((el) => el.type === NumberInput && el.props.ariaLabel === `border.${side}`).props;
  const link = () => elements().find((el) => el.type === "button").props;
  return { host, changes, onCommit, elements, field, link, shown: () => host.props.values };
}

describe("a width for each side", () => {
  it("is four numbers, each named, in a group that is named, and is let go of in each", () => {
    const { elements, field, onCommit } = edges({ top: 1, right: 2, bottom: 3, left: 4 });
    expect(elements().find((el) => el.props.role === "group").props["aria-label"]).toBe("Margins");
    expect(elements().filter((el) => el.type === NumberInput).map((el) => [el.props.ariaLabel, el.props.value])).toEqual([
      ["border.top", 1], ["border.bottom", 3], ["border.left", 4], ["border.right", 2],
    ]);
    expect(field("top")).toMatchObject({ drag: true, min: 0, max: 100, onCommit });
  });

  it("is one for all four while they are linked, as they are at first", () => {
    const { changes, field, link } = edges(all(0));
    expect(link()).toMatchObject({ "aria-pressed": true, title: "border.linked" });
    field("left").onChange(12);
    expect(changes).toEqual([all(12)]);
    expect(link()["aria-pressed"]).toBe(true);
  });

  it("is each its own once unlinked, and one again once linked", () => {
    const { changes, field, link, shown } = edges(all(10));
    link().onClick();
    expect(link()).toMatchObject({ "aria-pressed": false, title: "border.unlinked" });
    field("bottom").onChange(20);
    expect([changes, shown()]).toEqual([[{ bottom: 20 }], { ...all(10), bottom: 20 }]);
    link().onClick();
    // Linking changes nothing by itself.
    expect(changes).toHaveLength(1);
    field("top").onChange(5);
    expect(changes.at(-1)).toEqual(all(5));
  });

  it("comes unlinked where they differ, as a template's bar has them, or the first change would make them one", () => {
    const { changes, field, link } = edges({ ...all(4), bottom: 18 });
    expect(link()["aria-pressed"]).toBe(false);
    field("top").onChange(6);
    expect(changes).toEqual([{ top: 6 }]);
    // Also those that come to differ while it is open: a template put on.
    const open = edges(all(0));
    open.host.render({ values: { ...all(4), bottom: 18 } });
    expect(open.link()["aria-pressed"]).toBe(false);
  });

  it("has what the panel puts there beside the link, and the panel's own attributes", () => {
    const { host, elements } = edges(all(0), { children: <i data-testid="own" />, "data-frame-inner-border": "true" });
    expect(host.result.props["data-frame-inner-border"]).toBe("true");
    const order = elements().map((el) => el.props["data-testid"] ?? el.type).filter((type) => ["own", "button"].includes(type));
    expect(order).toEqual(["own", "button"]);
  });
});
