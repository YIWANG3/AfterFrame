// Provider tokens at rest: keychain-encrypted through Electron's safeStorage,
// with transparent migration of plaintext tokens in settings.json. Extracted
// from main.js (review 2026-09-16 §2). Injected rather than imported so the
// branches — no keychain, keychain denied, legacy plaintext — can be driven
// from a test:
//   safeStorage           { isEncryptionAvailable, encryptString, decryptString }
//   readAppSettings / updateAppSettings   settings.json (aiProviders.<id>)
// (A second migration, from the token store the sidecar kept in the catalog
// before 2026-04, was retired 2026-10-15: no user is on a build that old.)

function createTokenStore({ safeStorage, readAppSettings, updateAppSettings }) {
  function encryptToken(plaintext) {
    if (!safeStorage.isEncryptionAvailable()) return plaintext;
    return safeStorage.encryptString(plaintext).toString("base64");
  }

  function decryptToken(stored) {
    if (!stored) return null;
    const bytes = Buffer.from(stored, "base64");
    if (safeStorage.isEncryptionAvailable()) {
      try { return safeStorage.decryptString(bytes); } catch { /* check for legacy plaintext below */ }
    }
    // Never pass Chromium ciphertext on to a provider as a key, whether
    // access was denied or the keychain is now unavailable altogether.
    const head = bytes.subarray(0, 3).toString("latin1");
    if (head === "v10" || head === "v11") {
      console.warn("[tokens] stored token is encrypted but keychain decryption failed; treating as unconfigured");
      return null;
    }
    return stored;
  }

  function getStoredProviderConfig(provider) {
    const settings = readAppSettings();
    const entry = settings?.aiProviders?.[provider];
    if (!entry) return null;
    return { ...entry, token: decryptToken(entry.token) };
  }

  // A caller saving metadata in the same settings write can prepare the
  // encrypted entry without queueing a separate write.
  function encryptProviderConfig(config) {
    return {
      ...config,
      token: config.token ? encryptToken(config.token) : null,
    };
  }

  async function setStoredProviderConfig(provider, config) {
    const encrypted = encryptProviderConfig(config);
    await updateAppSettings((settings) => ({
      ...settings,
      aiProviders: {
        ...(settings.aiProviders || {}),
        [provider]: encrypted,
      },
    }));
    return { ...encrypted, token: config.token };
  }

  async function deleteStoredProviderConfig(provider) {
    await updateAppSettings((settings) => {
      const nextProviders = { ...(settings.aiProviders || {}) };
      delete nextProviders[provider];
      return { ...settings, aiProviders: nextProviders };
    });
  }

  async function getStoredProviderConfigWithMigration(provider) {
    const existing = getStoredProviderConfig(provider);
    if (existing?.token) {
      // Re-encrypt legacy plaintext tokens transparently
      const settings = readAppSettings();
      const raw = settings?.aiProviders?.[provider]?.token;
      if (raw && safeStorage.isEncryptionAvailable()) {
        try {
          Buffer.from(raw, "base64");
          safeStorage.decryptString(Buffer.from(raw, "base64"));
        } catch {
          // Was plaintext — re-save encrypted, unless a new key has been saved since.
          const encrypted = encryptProviderConfig({ token: existing.token });
          await updateAppSettings((now) => (now.aiProviders?.[provider]?.token === raw
            ? { ...now, aiProviders: { ...now.aiProviders, [provider]: encrypted } }
            : now));
        }
      }
      return existing;
    }
    return existing || null;
  }

  // The stored token for `provider`, as the sidecar wants it: { apiKey, baseUrl }.
  // openai_compatible packs both into one JSON token ({ token, base_url }); every
  // other type stores the key as-is. fallbackBaseUrl (the provider's own setting)
  // applies when the token carries no base_url, or is a plain string.
  async function providerCredentials(provider, providerType, { fallbackBaseUrl = null } = {}) {
    const config = await getStoredProviderConfigWithMigration(provider);
    let apiKey = config?.token || null;
    let baseUrl = fallbackBaseUrl || null;
    if (providerType === "openai_compatible" && apiKey) {
      let parsed = null;
      try { parsed = JSON.parse(apiKey); } catch { /* plain string token */ }
      if (parsed && typeof parsed === "object") {
        apiKey = parsed.token || null;
        baseUrl = parsed.base_url || baseUrl;
      }
    }
    return { apiKey, baseUrl };
  }

  return {
    decryptToken,
    encryptProviderConfig,
    getStoredProviderConfig,
    setStoredProviderConfig,
    deleteStoredProviderConfig,
    getStoredProviderConfigWithMigration,
    providerCredentials,
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  };
}

module.exports = { createTokenStore };
