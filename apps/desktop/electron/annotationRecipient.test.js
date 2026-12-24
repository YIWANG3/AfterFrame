const assert = require("node:assert/strict");
const test = require("node:test");
const { annotationRecipient, recipientLabel } = require("../shared/annotationRecipient.mjs");

test("show the real host, omitting URL parameters, path and login", () => {
  const baseUrl = "https://example@fixture.invalid:4242/api?test=1";
  const provider = annotationRecipient({ providers: [{ id: "studio", type: "openai_compatible", baseUrl, name: "Studio" }] });
  assert.equal(recipientLabel(provider), "fixture.invalid:4242 · Studio");
  assert.equal(recipientLabel({ type: "openai" }), "api.openai.com");
  assert.equal(recipientLabel({ type: "anthropic" }), "Anthropic");
  assert.equal(recipientLabel({ type: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" }),
    "generativelanguage.googleapis.com");
  for (const type of ["google", "ollama", "openai_compatible"]) assert.throws(() => recipientLabel({ type }));
  assert.throws(() => recipientLabel({ type: "openai_compatible", baseUrl: "file:///fixture" }));
});

test("an intentionally disabled service is not automatically replaced", () => {
  const providers = [{ id: "disabled", keyRemoved: true }, { id: "other" }];
  assert.equal(annotationRecipient({ providers, activeProviderId: "disabled" }), null);
  assert.equal(annotationRecipient({ providers, activeProviderId: null }), null);
  assert.equal(annotationRecipient({ providers, activeProviderId: "other" }).id, "other");
});

test("review uses the same legacy connection and missing-selection fallback as dispatch", () => {
  const stored = { provider: "anthropic", model: "vision" };
  assert.deepEqual(annotationRecipient(stored), {
    id: "anthropic", type: "anthropic", name: "Anthropic", model: "vision", baseUrl: null,
  });
  const providers = [{ id: "cleared", keyRemoved: true }, { id: "ready", type: "openai" }];
  assert.equal(annotationRecipient({ providers, activeProviderId: "deleted" }).id, "ready");
  assert.equal(annotationRecipient({ providers }).id, "ready");
});
