import { beforeEach, expect, it, vi } from "vitest";
import { confirmService, isConfirmed } from "./confirmedServices";

const stored = new Map();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) });
});

it("a service that was agreed to is known by its host, and another or another account is not", () => {
  const studio = { type: "openai_compatible", baseUrl: "https://user:made-up@studio.example/v1?key=made-up", model: "a" };
  const plan = { type: "chatgpt", baseUrl: null, account: "one@example.com" };
  expect(isConfirmed(studio)).toBe(false);
  confirmService(studio);
  confirmService(plan);
  expect(isConfirmed({ ...studio, model: "b" })).toBe(true);
  expect(isConfirmed({ ...studio, baseUrl: "https://other.example/v1" })).toBe(false);
  expect(isConfirmed(plan)).toBe(true);
  expect(isConfirmed({ ...plan, account: "two@example.com" })).toBe(false);
  expect([...stored.values()].join()).not.toContain("made-up");
});

it("asks again where nothing can be kept", () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
  confirmService({ type: "anthropic", baseUrl: null });
  expect(isConfirmed({ type: "anthropic", baseUrl: null })).toBe(false);
});
