// The rows below the box, and what a paste comes to.
import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../testing/hookHost";
import SearchBox from "./SearchBox";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }), initReactI18next: { type: "3rdParty", init() {} } }));
vi.mock("./annotation/tagStore", () => ({ useTagGroups: () => [], groupLabel: () => "", tagLabel: (tag) => tag }));

const FOUND = { list: null, names: 0, filters: [] };

function box(props) {
  const host = hookHost(SearchBox, { query: "", setQuery: vi.fn(), onSubmit: vi.fn(), onFindAsList: vi.fn(), image: { busy: false, error: null, clearError: vi.fn() }, pictures: null, found: null, ...props });
  const find = (match) => elementsOf(host.tree).find(match);
  const input = () => find((element) => element.props["data-toolbar-search"]);
  input().props.onFocus();
  host.render();
  return { host, input, row: (id) => find((element) => element.props["data-testid"] === id) };
}

describe("the search box", () => {
  it("offers to look a text up as names once the search has counted them", () => {
    const { host, row } = box({ query: "Canon R5M2 2025" });
    expect(row("search-as-list")).toBeUndefined();
    host.render({ found: { ...FOUND, names: 2 } });
    row("search-as-list").props.onClick();
    expect(host.props.onFindAsList).toHaveBeenCalledOnce();
    host.render({ found: { ...FOUND, list: { limit: 50, keywords: [] } } });
    expect(row("search-as-list")).toBeUndefined();
  });

  it("offers the picture model beside an answer, not beside a list or before there is one", () => {
    const { host, row } = box({ query: "cat", pictures: { installed: false, indexed: 0 } });
    expect(row("search-set-up")).toBeUndefined();
    host.render({ found: FOUND });
    expect(row("search-set-up")).toBeDefined();
    host.render({ found: { ...FOUND, list: { limit: 50, keywords: [] } } });
    expect(row("search-set-up")).toBeUndefined();
  });

  // It used to read the names out of the text itself, and a page of it ended
  // in "Maximum call stack size exceeded".
  it("shows a page of pasted text like any other", () => {
    const { input } = box({ query: `${"a ".repeat(150_000)}IMG_1234.jpg` });
    expect(input().props).toMatchObject({ value: expect.stringContaining("IMG_1234.jpg"), maxLength: 40_000 });
  });

  it("puts a pasted column on one line, and leaves one line to the input", () => {
    const insert = vi.fn();
    vi.stubGlobal("document", { execCommand: insert });
    const { input } = box({ query: "" });
    const paste = (text) => {
      const event = { clipboardData: { files: [], getData: () => text }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      input().props.onPaste(event);
      return event.preventDefault.mock.calls.length;
    };
    expect([paste("1723 1746"), paste("1723\n1746\r\n")]).toEqual([0, 1]);
    expect(insert.mock.calls).toEqual([["insertText", false, "1723, 1746"]]);
    vi.unstubAllGlobals();
  });
});
