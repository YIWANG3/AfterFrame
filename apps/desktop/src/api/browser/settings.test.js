// The web build's language: a link's ?lang=, then the one chosen here, then
// the system's. The page itself is e2e-web/18-web-language.spec.js.

import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = new Map();
let settings;

// A browser whose interface is in `system` and that asks websites for `asks`.
function browser({ system = "en-US", asks = system, url = "https://site.test/try/web.html", state = null } = {}) {
  vi.stubGlobal("location", new URL(url));
  vi.stubGlobal("navigator", { language: asks });
  vi.stubGlobal("history", { state, replaceState: vi.fn((_state, _title, next) => vi.stubGlobal("location", new URL(next))) });
  vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({ resolvedOptions: () => ({ locale: system }) });
}

beforeEach(async () => {
  vi.restoreAllMocks();
  saved.clear();
  vi.stubGlobal("localStorage", { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) });
  browser();
  settings = await import("./settings");
});

describe("the web build's language", () => {
  it.each([["en-US", "en"], ["zh-CN", "zh-CN"], ["zh-Hans-US", "zh-CN"], ["zh-TW", "zh-CN"], ["ja", "en"]])("a %s system opens it in %s", (system, locale) => {
    browser({ system });
    expect(settings.getInitialLocale()).toBe(locale);
  });

  it("goes by the system, not by the languages asked of websites", () => {
    browser({ system: "en-US", asks: "zh-CN" });
    expect(settings.getInitialLocale()).toBe("en");
    browser({ system: "zh-CN", asks: "en" });
    expect(settings.getInitialLocale()).toBe("zh-CN");
  });

  it("a language chosen here stays", () => {
    expect(settings.settingsMethods.setLocale("zh-CN")).toBe("zh-CN");
    expect(settings.getInitialLocale()).toBe("zh-CN");
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("a link's language is used until another is chosen", () => {
    saved.set("afterframe.locale", "en");
    browser({ url: "https://site.test/try/web.html?lang=zh-CN&x=1", state: { afterframeLayers: 1 } });
    expect(settings.getInitialLocale()).toBe("zh-CN");
    settings.settingsMethods.setLocale("en");
    expect(location.href).toBe("https://site.test/try/web.html?x=1");
    expect(history.replaceState.mock.calls[0][0]).toEqual({ afterframeLayers: 1 });
    expect(settings.getInitialLocale()).toBe("en");
  });
});
