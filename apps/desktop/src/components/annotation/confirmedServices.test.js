import { beforeEach, expect, it, vi } from "vitest";
import { confirmService, isConfirmed } from "./confirmedServices";

const stored = new Map();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) });
});

it("a service that was agreed to is known by its address, and another or another account is not", () => {
  const studio = { type: "openai_compatible", baseUrl: "https://studio.example/v1", model: "a" };
  const plan = { type: "chatgpt", baseUrl: null, account: "one@example.com" };
  expect(isConfirmed(studio)).toBe(false);
  confirmService(studio);
  confirmService(plan);
  expect(isConfirmed({ ...studio, model: "b" })).toBe(true);
  for (const baseUrl of ["https://other.example/v1", "http://studio.example/v1", "https://studio.example/cloud/v1"]) {
    expect(isConfirmed({ ...studio, baseUrl })).toBe(false);
  }
  expect(isConfirmed(plan)).toBe(true);
  expect(isConfirmed({ ...plan, account: "two@example.com" })).toBe(false);
});

it("an address with a key in it isn't kept, and is asked about each time", () => {
  for (const baseUrl of ["https://user:made-up@studio.example/v1", "https://studio.example/v1?key=made-up"]) {
    confirmService({ type: "openai_compatible", baseUrl });
    expect(isConfirmed({ type: "openai_compatible", baseUrl })).toBe(false);
  }
  expect([...stored.values()].join()).not.toContain("made-up");
});

it("asks again where nothing can be kept", () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
  confirmService({ type: "anthropic", baseUrl: null });
  expect(isConfirmed({ type: "anthropic", baseUrl: null })).toBe(false);
});
