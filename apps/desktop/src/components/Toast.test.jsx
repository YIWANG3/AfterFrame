// The toasts there are (useToasts): one card of a key, and those of an opening of the
// editor taken down together as it is over.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

import { effectHost } from "../testing/effectHost";
import { OPENING_TOASTS, toastOf } from "./editor/openRecipe";
import { useToasts } from "./Toast";

let host;
const titles = () => host.result.toasts.map(({ title }) => title);
beforeEach(() => {
  vi.useFakeTimers();
  host = effectHost(useToasts);
});
afterEach(() => vi.useRealTimers());

describe("the toasts of an opening of the editor", () => {
  const says = (word) => toastOf([{ key: word }], (key) => key);

  it("are one card, the last one said", () => {
    for (const word of ["one", "two", "three"]) host.result.pushToast(says(word));
    expect(titles()).toEqual(["three"]);
  });

  it("go together, and nothing else goes with them", () => {
    host.result.pushToast({ key: "saved", title: "Saved" });
    host.result.pushToast({ title: "another" });
    host.result.pushToast(says("the original changed"));
    for (const key of [OPENING_TOASTS.fonts, OPENING_TOASTS.keptBack]) host.result.pushToast({ key, title: key });
    expect(titles()).toHaveLength(5);
    host.result.dismissToasts(Object.values(OPENING_TOASTS));
    expect(titles()).toEqual(["Saved", "another"]);
    // With none of them up nothing is rendered for it.
    const { renders } = host;
    host.result.dismissToasts(Object.values(OPENING_TOASTS));
    expect(host.renders).toBe(renders);
  });
});
