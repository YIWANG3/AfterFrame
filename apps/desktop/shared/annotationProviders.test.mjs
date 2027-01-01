import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODEL, activeAnnotationProvider, annotationSettings, applyAnnotationProvider, currentModel } from "./annotationProviders.mjs";

test("no provider starts with a model that is replaced", () => {
  for (const [type, model] of Object.entries(DEFAULT_MODEL)) assert.equal(currentModel({ type, model }), model, type);
});

test("a retired model is read as the one in its place, whatever else is saved", () => {
  const stored = {
    providers: [
      { id: "a", type: "anthropic", name: "Mine", model: "claude-sonnet-4-5" },
      { id: "b", type: "openai", model: "gpt-4.1-mini", baseUrl: "" },
      { id: "c", type: "openai", model: "gpt-4.1-mini", baseUrl: "https://own.invalid/v1" },
      { id: "d", type: "openai_compatible", model: "claude-sonnet-4-5", baseUrl: "https://own.invalid/v1" },
    ],
    activeProviderId: "b",
  };
  const before = JSON.parse(JSON.stringify(stored));
  assert.deepEqual(annotationSettings(stored).providers, [
    { ...stored.providers[0], model: "claude-sonnet-5-6" },
    { ...stored.providers[1], model: "gpt-6-luna" },
    stored.providers[2], stored.providers[3],
  ]);
  assert.equal(activeAnnotationProvider(stored).model, "gpt-6-luna");
  assert.deepEqual(stored, before);
});

test("of two providers with one id only the first is read", () => {
  const providers = [{ id: "a", type: "openai", model: "gpt-6-sol" }, { id: "a", type: "openai", model: "gpt-4o" }, { id: "b", type: "ollama", model: "llava" }];
  assert.deepEqual(annotationSettings({ providers, activeProviderId: "a" }).providers, [providers[0], providers[2]]);
});

test("a retired model that is typed in is read as the one in its place", () => {
  const save = (provider) => annotationSettings(applyAnnotationProvider({}, { kind: "add", provider, apiKey: "k" }, () => false).settings).providers[0].model;
  const provider = { id: "a", name: "", type: "openai", baseUrl: "", model: "gpt-4o" };
  assert.equal(save(provider), "gpt-6-luna");
  assert.equal(save({ ...provider, baseUrl: "https://own.invalid/v1" }), "gpt-4o");
  assert.equal(save({ ...provider, model: "gpt-6-sol" }), "gpt-6-sol");
});
