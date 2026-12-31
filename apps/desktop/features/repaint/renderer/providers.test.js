// The models that are offered until a provider has listed its own.
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { getProviderType } from "./providers";

vi.mock("../../../src/api", () => ({ default: {} }));
vi.mock("../../../src/ui", () => ({ Button: null, Modal: null, Select: null, TextInput: null }));

// The panel has the first of them in use until another is picked, an agent leaves the model
// out, and then it is the sidecar that picks one.
it("offers first the one the sidecar takes where none was picked", () => {
  const sidecar = readFileSync(new URL("../../../../../services/sidecar/src/media_workspace/ai_repaint.py", import.meta.url), "utf8");
  for (const [type, name] of Object.entries({ openai: "OPENAI", openai_compatible: "OPENAI", jimeng: "JIMENG", ark: "ARK" })) {
    const [, model] = new RegExp(`^DEFAULT_${name}_MODEL = "(.+)"$`, "m").exec(sidecar);
    expect([type, getProviderType(type).defaultModels[0].id]).toEqual([type, model]);
  }
});

it("offers none that its provider has shut down", () => {
  const offered = ["openai", "openai_compatible", "ark"].flatMap((type) => getProviderType(type).defaultModels.map(({ id }) => id));
  for (const gone of [
    "gpt-image-1", "gpt-image-1.5", "gpt-image-1-mini", "chatgpt-image-latest", // October 23 and December 1, 2026
    "doubao-seedream-4-5-251128", "doubao-seedream-5-0-260128", "doubao-seedream-5-0-lite-260128", "doubao-seedream-4-0-250828", // November 24, 2026
  ]) expect(offered).not.toContain(gone);
});
