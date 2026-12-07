// Over a template's element in Properties: the template's name, Change template, and
// Restore all only while anything of it is changed or deleted.

import { afterEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import TemplateHeader from "./TemplateHeader";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

afterEach(() => { vi.unstubAllGlobals(); });

const opened = (props) => elementsOf(hookHost(TemplateHeader, props).tree);
const byTestId = (elements, id) => elements.find((el) => el.props["data-testid"] === id);

describe("the template's row over an element", () => {
  it("names the template and changes it", () => {
    const onSwitch = vi.fn();
    const elements = opened({ name: "Bar · ID", onSwitch });
    expect(byTestId(elements, "instance-header").props.children).toBe("Bar · ID");
    const change = byTestId(elements, "instance-switch");
    expect(change.props.children).toBe("instance.switch");
    change.props.onClick();
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("has Restore all only while something of the template is changed or deleted", () => {
    vi.stubGlobal("Element", class Element {}); // a click, not a key: no element has the focus
    const onRestoreAll = vi.fn();
    expect(byTestId(opened({ name: "Bar", changed: false, onRestoreAll }), "instance-restore-all")).toBeUndefined();
    const restore = byTestId(opened({ name: "Bar", changed: true, onRestoreAll }), "instance-restore-all");
    expect(restore.props.children).toBe("instance.restoreAll");
    restore.props.onClick({ currentTarget: {} });
    expect(onRestoreAll).toHaveBeenCalledTimes(1);
  });
});
