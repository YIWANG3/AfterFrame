// A name typed in place: what Return confirms, and what it leaves to a word being composed.

import { describe, expect, it, vi } from "vitest";
import { hookHost } from "../testing/hookHost";
import InlineEdit from "./InlineEdit";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/hookHost")).hooks }));

function typed(value, props = {}) {
  const [onConfirm, onCancel] = [vi.fn(), vi.fn()];
  const host = hookHost(InlineEdit, { initial: "Tokyo", onConfirm, onCancel, ...props });
  host.tree.props.onChange({ target: { value } });
  host.render();
  const key = (name, nativeEvent = {}) => host.tree.props.onKeyDown({ key: name, nativeEvent, preventDefault: vi.fn() });
  return { onConfirm, onCancel, key };
}

describe("Return", () => {
  it("confirms what was typed", () => {
    const { onConfirm, onCancel, key } = typed(" Kyoto ");
    key("Enter");
    expect([onConfirm.mock.calls, onCancel.mock.calls.length]).toEqual([[["Kyoto"]], 0]);
  });

  it("only ends a word being composed: the name is confirmed by the next one", () => {
    const { onConfirm, onCancel, key } = typed("京都");
    key("Enter", { isComposing: true });
    expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 0]);
    key("Enter");
    expect(onConfirm.mock.calls).toEqual([["京都"]]);
  });

  it("cancels an emptied name, unless an empty one is a name: then it is confirmed as one", () => {
    const plain = typed("  ");
    plain.key("Enter");
    expect([plain.onConfirm.mock.calls.length, plain.onCancel.mock.calls.length]).toEqual([0, 1]);
    const empty = typed("  ", { allowEmpty: true });
    empty.key("Enter");
    expect([empty.onConfirm.mock.calls, empty.onCancel.mock.calls.length]).toEqual([[[""]], 0]);
    // Empty to begin with, it is no change.
    const none = typed("", { initial: "", allowEmpty: true });
    none.key("Enter");
    expect([none.onConfirm.mock.calls.length, none.onCancel.mock.calls.length]).toEqual([0, 1]);
  });
});
