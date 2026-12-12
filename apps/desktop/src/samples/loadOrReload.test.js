import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrReload } from "./loadOrReload";

const gone = new TypeError("Failed to fetch dynamically imported module");
const fails = () => Promise.reject(gone);
const tick = () => new Promise((resolve) => setTimeout(resolve));
let reload;
let stored;

beforeEach(() => {
  reload = vi.fn();
  stored = new Map();
  vi.stubGlobal("window", { location: { reload } });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("sessionStorage", {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a lazy chunk that cannot be fetched", () => {
  it("reloads the page once, and is an error the second time", async () => {
    const settled = vi.fn();
    loadOrReload(fails).then(settled, settled);
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
    await expect(loadOrReload(fails)).rejects.toBe(gone);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads again for a later redeploy, once a load has worked", async () => {
    loadOrReload(fails);
    await tick();
    expect(await loadOrReload(async () => "module")).toBe("module");
    loadOrReload(fails);
    await tick();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("is an error without a network or without storage", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    await expect(loadOrReload(fails)).rejects.toBe(gone);
    vi.stubGlobal("navigator", { onLine: true });
    const blocked = () => { throw new Error("SecurityError"); };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    await expect(loadOrReload(fails)).rejects.toBe(gone);
    expect(await loadOrReload(async () => "module")).toBe("module");
    expect(reload).not.toHaveBeenCalled();
  });
});
