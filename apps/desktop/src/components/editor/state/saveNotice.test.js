import { describe, expect, it } from "vitest";
import { saveNotice } from "./saveNotice";

const t = (key, values) => (values ? `${key} ${values.count}` : key);
const said = (saved) => saveNotice(saved, t)?.title ?? null;

describe("what a save says beside that the file is there", () => {
  it("is what is not on the file, both where it is a logo and stickers, before what the library has not", () => {
    expect(said({ missingLogos: 1 })).toBe("overlay.savedMissingLogo");
    expect(said({ missingLogos: 2, unregistered: true })).toBe("overlay.savedMissingLogo");
    expect(said({ missing: 3 })).toBe("overlay.savedMissing 3");
    expect(said({ missing: 3, missingLogos: 1 })).toBe("overlay.savedMissingWithLogo 3");
  });

  it("is nothing where all of it is", () => {
    expect(saveNotice({ path: "/a.jpg", recipe: { stored: true } }, t)).toBe(null);
  });
});
