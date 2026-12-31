// What Escape does in the search field of a library page's toolbar.
import { expect, it, vi } from "vitest";
import { elementsOf } from "../testing/hookHost";
import ToolbarSearch from "./ToolbarSearch";

function press(key, query, { isComposing = false, ...rest } = {}) {
  const onChange = vi.fn();
  const input = elementsOf(ToolbarSearch({ query, onChange, placeholder: "Search" })).find(({ type }) => type === "input");
  const event = { key, ...rest, nativeEvent: { isComposing }, stopPropagation: vi.fn() };
  input.props.onKeyDown(event);
  return { texts: onChange.mock.calls.flat(), kept: event.stopPropagation.mock.calls.length > 0 };
}

it("is emptied by Escape, which goes no further", () => {
  expect(press("Escape", "blue")).toEqual({ texts: [""], kept: true });
});

it.each([
  ["Escape in an empty box", "Escape", ""],
  ["Escape while a word is composed", "Escape", "blue", { isComposing: true }],
  ["Escape held down", "Escape", "blue", { repeat: true }],
  ...["metaKey", "ctrlKey", "altKey", "shiftKey"].map((modifier) => [`Escape with ${modifier}`, "Escape", "blue", { [modifier]: true }]),
  ["any other key", "a", "blue"],
])("leaves %s alone", (_, ...pressed) => {
  expect(press(...pressed)).toEqual({ texts: [], kept: false });
});
