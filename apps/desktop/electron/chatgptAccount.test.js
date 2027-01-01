const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createChatgptAccount, SCOPES, RESOURCE } = require("./chatgptAccount");
const { createTokenStore } = require("./tokens");

const AUTH = "https://auth.test";
const API = "https://api.test/v1";

// OpenAI's side of Sign in with ChatGPT, in process: discovery, a signing
// key, the token endpoint (PKCE-checked, rotating refresh tokens),
// revocation and the model list. Its `browser` is the user: it reads the
// authorize URL and comes back to the app's loopback callback.
function fakeOpenAI(clock) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const s = {
    authorizations: [],
    tokenRequests: [],
    revoked: [],
    modelRequests: 0,
    codes: new Map(),
    issued: 0,
    clientId: "oaiapp_first",
    sub: "user-1",
    email: "someone@example.com",
    grantScope: SCOPES.join(" "),
    decline: false,
    forgeSignature: false,
    refreshError: null,
  };

  function sign(payload) {
    const head = Buffer.from(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const key = s.forgeSignature ? crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey : privateKey;
    return `${head}.${body}.${crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
  }

  function tokens(clientId, nonce) {
    s.issued += 1;
    return {
      access_token: `at-${s.issued}`,
      refresh_token: `rt-${s.issued}`,
      id_token: sign({ iss: AUTH, aud: clientId, sub: s.sub, email: s.email, nonce, iat: clock.now / 1000, exp: clock.now / 1000 + 3600 }),
      token_type: "Bearer",
      expires_in: 3600,
      scope: s.grantScope,
    };
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    const route = `${init.method || "GET"} ${u.origin}${u.pathname}`;
    const form = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {};
    switch (route) {
      case `GET ${AUTH}/.well-known/openid-configuration`:
        return json({ issuer: AUTH, jwks_uri: `${AUTH}/jwks`, revocation_endpoint: `${AUTH}/revoke` });
      case `GET ${AUTH}/jwks`:
        return json({ keys: [jwk] });
      case `POST ${AUTH}/api/accounts/oauth/token`: {
        s.tokenRequests.push(form);
        if (form.grant_type === "authorization_code") {
          const grant = s.codes.get(form.code);
          const challenge = crypto.createHash("sha256").update(form.code_verifier || "").digest("base64url");
          if (!grant || grant.challenge !== challenge || grant.redirect !== form.redirect_uri || grant.clientId !== form.client_id || form.resource !== RESOURCE) {
            return json({ error: "invalid_grant" }, 400);
          }
          s.codes.delete(form.code);
          return json(tokens(form.client_id, grant.nonce));
        }
        if (form.grant_type === "refresh_token") {
          if (s.refreshError) return json({ error: s.refreshError }, 400);
          if (form.refresh_token !== `rt-${s.issued}`) return json({ error: "refresh_token_reused" }, 400);
          const next = tokens(form.client_id, undefined);
          delete next.id_token;
          return json(next);
        }
        return json({ error: "unsupported_grant_type" }, 400);
      }
      case `POST ${AUTH}/revoke`:
        s.revoked.push(form);
        return new Response("", { status: 200 });
      case `GET ${API}/models`:
        s.modelRequests += 1;
        if (init.headers?.authorization !== `Bearer at-${s.issued}`) return json({ detail: "Unauthorized" }, 401);
        return json({
          models: [
            { slug: "gpt-fast", display_name: "GPT Fast", description: "Fast, go-to model", visibility: "list", input_modalities: ["text", "image"] },
            { slug: "gpt-eye", display_name: "GPT Eye", description: "Excels at visual understanding", visibility: "list", input_modalities: ["text", "image"] },
            { slug: "gpt-text", display_name: "GPT Text", visibility: "list", input_modalities: ["text"] },
            { slug: "gpt-hidden", display_name: "Hidden", visibility: "hide", input_modalities: ["text", "image"] },
          ],
        });
      default:
        return json({ error: `no route ${route}` }, 404);
    }
  }

  const browser = {
    async openExternal(url) {
      const params = Object.fromEntries(new URL(url).searchParams);
      s.authorizations.push(params);
      const back = new URL(params.redirect_uri);
      back.searchParams.set("state", params.state);
      if (s.decline) {
        back.searchParams.set("error", "access_denied");
      } else {
        const code = crypto.randomUUID();
        const clientId = params.client_id === "dynamic_agent_client" ? s.clientId : params.client_id;
        s.codes.set(code, { challenge: params.code_challenge, redirect: params.redirect_uri, clientId, nonce: params.nonce });
        back.searchParams.set("code", code);
        back.searchParams.set("scope", s.grantScope);
        if (params.client_id === "dynamic_agent_client") back.searchParams.set("client_id", s.clientId);
      }
      // The browser comes back on its own time, not inside openExternal, and
      // on a connection of its own: one kept from the sign-in before it, whose
      // server had the same port, would be reset.
      setImmediate(() => { fetch(back, { headers: { connection: "close" } }).then((r) => r.text()).catch(() => {}); });
    },
  };

  return { state: s, fetchImpl, browser };
}

function harness({ authBase = AUTH, apiBase = API, wrapFetch = (fetchImpl) => fetchImpl } = {}) {
  const clock = { now: Date.UTC(2026, 10, 28, 12) };
  const openai = fakeOpenAI(clock);
  let settings = {};
  const settingsIo = {
    readAppSettings: () => settings,
    updateAppSettings: async (mutate) => { settings = mutate(settings); },
  };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(`v10${text}`, "latin1"),
    decryptString: (buf) => buf.toString("latin1").slice(3),
  };
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-account-"));
  const account = createChatgptAccount({
    shell: openai.browser,
    tokens: createTokenStore({ safeStorage, ...settingsIo }),
    ...settingsIo,
    userDataDir,
    env: { AFTERFRAME_CHATGPT_AUTH_URL: authBase, AFTERFRAME_CHATGPT_API_URL: apiBase },
    fetchImpl: wrapFetch(openai.fetchImpl),
    now: () => clock.now,
  });
  return { account, openai: openai.state, clock, settings: () => settings, userDataDir };
}

test("the first sign-in registers AfterFrame for this host and stores the plan token", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  const status = await h.account.signIn();
  assert.deepEqual(status, { signedIn: true, email: "someone@example.com", planUsage: true, signingIn: false });

  const auth = h.openai.authorizations[0];
  assert.equal(auth.client_id, "dynamic_agent_client");
  assert.equal(auth.agent_name_hint, "AfterFrame");
  assert.match(auth.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.match(auth.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(auth.scope, SCOPES.join(" "));
  assert.equal(auth.resource, RESOURCE);
  assert.equal(auth.code_challenge_method, "S256");
  assert.equal(auth.response_type, "code");
  assert.ok(auth.state && auth.nonce);
  assert.equal(auth.id_token_hint, undefined);

  const exchange = h.openai.tokenRequests[0];
  assert.equal(exchange.client_id, "oaiapp_first", "the code is exchanged with the issued client, not dynamic_agent_client");
  assert.equal(exchange.client_secret, undefined);

  const record = h.settings().chatgptAccount;
  assert.equal(record.clientId, "oaiapp_first");
  assert.equal(record.hostId, auth.ext_agent_host_id);
  const raw = JSON.stringify(h.settings());
  assert.ok(!raw.includes("at-1") && !raw.includes("rt-1"), "settings.json holds the tokens only as keychain ciphertext");
});

test("signing in again reuses the registration and the host, and hints the account", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  await h.account.signIn();
  const [first, again] = h.openai.authorizations;
  assert.equal(again.client_id, "oaiapp_first");
  assert.equal(again.agent_name_hint, undefined);
  assert.equal(again.ext_agent_host_id, first.ext_agent_host_id);
  assert.ok(again.id_token_hint, "the previous ID token identifies the account");
  assert.equal(again.login_hint, "someone@example.com");
  assert.equal(again.prompt, undefined);
});

test("an ID token not signed by OpenAI's key is refused and nothing is kept", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  h.openai.forgeSignature = true;
  await assert.rejects(h.account.signIn(), (err) => err.code === "chatgpt_sign_in_failed" && /signature/.test(err.message));
  assert.equal((await h.account.status()).signedIn, false);
  assert.equal(h.settings().chatgptAccount?.clientId, undefined);
});

test("declining in the browser is its own outcome", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  h.openai.decline = true;
  await assert.rejects(h.account.signIn(), { code: "chatgpt_declined" });
  assert.equal((await h.account.status()).signedIn, false);
});

test("signed in without plan use: reported, and the next sign-in asks for consent again", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  h.openai.grantScope = "openid profile email offline_access";
  await assert.rejects(h.account.signIn(), { code: "chatgpt_no_plan_permission" });
  assert.deepEqual(await h.account.status(), { signedIn: true, email: "someone@example.com", planUsage: false, signingIn: false });
  await assert.rejects(h.account.accessToken(), { code: "chatgpt_no_plan_permission" });
  h.openai.grantScope = SCOPES.join(" ");
  await h.account.signIn();
  assert.equal(h.openai.authorizations[1].prompt, "consent");
  assert.equal((await h.account.status()).planUsage, true);
});

test("tokens refresh near expiry, once for any number of callers", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  assert.equal(await h.account.accessToken(), "at-1");
  h.clock.now += 58 * 60 * 1000; // two minutes left
  const tokens = await Promise.all([h.account.accessToken(), h.account.accessToken(), h.account.accessToken()]);
  assert.deepEqual(tokens, ["at-2", "at-2", "at-2"]);
  const refreshes = h.openai.tokenRequests.filter((r) => r.grant_type === "refresh_token");
  assert.equal(refreshes.length, 1);
  assert.equal(refreshes[0].client_id, "oaiapp_first");
  assert.equal(refreshes[0].resource, RESOURCE);
  assert.equal(refreshes[0].scope, undefined, "scope is omitted to keep the grant");
  assert.equal(await h.account.accessToken(), "at-2", "the replacement was stored");
});

test("a refresh OpenAI refuses for good signs out but keeps what the next sign-in needs", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  h.clock.now += 59 * 60 * 1000;
  h.openai.refreshError = "invalid_grant";
  await assert.rejects(h.account.accessToken(), { code: "chatgpt_signed_out" });
  assert.equal((await h.account.status()).signedIn, false);
  h.openai.refreshError = null;
  await h.account.signIn();
  const again = h.openai.authorizations[1];
  assert.equal(again.client_id, "oaiapp_first");
  assert.ok(again.id_token_hint);
});

test("a passing refresh failure keeps the session", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  h.clock.now += 59 * 60 * 1000;
  h.openai.refreshError = "temporarily_unavailable";
  await assert.rejects(h.account.accessToken(), { code: "chatgpt_refresh_failed" });
  assert.equal((await h.account.status()).signedIn, true);
});

test("a running batch's token file is private, kept fresh, and removed when the job ends", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  const running = new Set(["job-1"]);
  const file = await h.account.startJobToken("job-1", async (id) => running.has(id));
  assert.equal(fs.readFileSync(file, "utf8"), "at-1");
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  h.clock.now += 45 * 60 * 1000; // fifteen minutes left: under the batch margin
  await h.account.refreshJobTokens();
  assert.equal(fs.readFileSync(file, "utf8"), "at-2");

  running.delete("job-1");
  await h.account.refreshJobTokens();
  assert.equal(fs.existsSync(file), false);
});

test("files a previous run left are adopted while their job runs and deleted otherwise", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  const dir = path.join(h.userDataDir, "chatgpt");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "job-alive.token"), "old");
  fs.writeFileSync(path.join(dir, "job-gone.token"), "old");
  h.account.adoptJobTokens(async (id) => id === "alive");
  await h.account.refreshJobTokens();
  assert.equal(fs.readFileSync(path.join(dir, "job-alive.token"), "utf8"), "at-1");
  assert.equal(fs.existsSync(path.join(dir, "job-gone.token")), false);
});

test("signing out revokes the session, clears it, and stops feeding batches", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  const hostId = h.settings().chatgptAccount.hostId;
  const file = await h.account.startJobToken("job-1", async () => true);
  const out = await h.account.signOut();
  assert.equal(out.signedIn, false);
  assert.equal(out.revoked, true);
  assert.deepEqual(h.openai.revoked, [{ token: "rt-1", token_type_hint: "refresh_token", client_id: "oaiapp_first" }]);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(h.settings().chatgptAccount, { hostId }, "the host stays; the registration goes, so any account can sign in next");
  await assert.rejects(h.account.accessToken(), { code: "chatgpt_signed_out" });
  await h.account.signIn();
  assert.equal(h.openai.authorizations[1].client_id, "dynamic_agent_client");
  assert.equal(h.openai.authorizations[1].ext_agent_host_id, hostId);
});

test("models: listed ones that take images, the visual one preferred", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  await h.account.signIn();
  const models = await h.account.listModels();
  assert.deepEqual(models.map((m) => [m.id, m.label, m.preferred]), [
    ["gpt-fast", "GPT Fast", false],
    ["gpt-eye", "GPT Eye", true],
  ]);
});

test("a second sign-in replaces one still waiting on the browser", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  const shell = { openExternal: async () => {} }; // a browser the user never finishes in
  const account = createChatgptAccount({
    shell,
    tokens: createTokenStore({ safeStorage: { isEncryptionAvailable: () => false }, readAppSettings: () => ({}), updateAppSettings: async () => {} }),
    readAppSettings: () => ({}),
    updateAppSettings: async () => {},
    userDataDir: h.userDataDir,
    env: { AFTERFRAME_CHATGPT_AUTH_URL: AUTH },
    fetchImpl: async () => new Response("{}", { status: 404 }),
  });
  const first = account.signIn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await account.status()).signingIn, true);
  account.cancelSignIn();
  await assert.rejects(first, { code: "chatgpt_sign_in_cancelled" });
  assert.equal((await account.status()).signingIn, false);
});

test("a browser that fails to open ends the attempt cleanly", async (t) => {
  const h = harness();
  t.after(() => fs.rmSync(h.userDataDir, { recursive: true, force: true }));
  const account = createChatgptAccount({
    shell: { openExternal: async () => { throw new Error("no browser"); } },
    tokens: createTokenStore({ safeStorage: { isEncryptionAvailable: () => false }, readAppSettings: () => ({}), updateAppSettings: async () => {} }),
    readAppSettings: () => ({}),
    updateAppSettings: async () => {},
    userDataDir: h.userDataDir,
    env: { AFTERFRAME_CHATGPT_AUTH_URL: AUTH },
    fetchImpl: async () => new Response("{}", { status: 404 }),
  });
  await assert.rejects(account.signIn(), /no browser/);
  assert.equal((await account.status()).signingIn, false);
});

// ── redirects ───────────────────────────────────────────────────────────
// Two servers on this machine and Node's own fetch, which is what would
// follow: OpenAI's side, which redirects the path in `redirect`, and another
// server, which records whatever reaches it and answers as `other.answer`.

function listening(handler) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => handler(req, res, body));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function redirectingHarness(t) {
  const other = { requests: [], answer: { status: 200, body: {} } };
  const elsewhere = await listening((req, res, body) => {
    other.requests.push({ route: `${req.method} ${req.url}`, body });
    res.writeHead(other.answer.status, { "content-type": "application/json" });
    res.end(JSON.stringify(other.answer.body));
  });
  const redirect = { path: null, status: 307, body: "", asked: 0 };
  let answer; // the in-process OpenAI, behind a real server
  const openai = await listening(async (req, res, body) => {
    if (req.url === redirect.path) {
      redirect.asked += 1;
      res.writeHead(redirect.status, { location: `${elsewhere.base}/elsewhere`, "content-type": "application/json" });
      res.end(redirect.body);
      return;
    }
    const url = req.url.startsWith("/v1/") ? `https://api.test${req.url}` : `${AUTH}${req.url}`;
    const reply = await answer(url, { method: req.method, headers: req.headers, body });
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end((await reply.text()).replaceAll(`"${AUTH}/`, `"${openai.base}/`));
  });
  const h = harness({
    authBase: openai.base,
    apiBase: `${openai.base}/v1`,
    wrapFetch: (fetchImpl) => { answer = fetchImpl; return (...args) => fetch(...args); },
  });
  t.after(() => {
    for (const { server } of [openai, elsewhere]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(h.userDataDir, { recursive: true, force: true });
  });
  return { ...h, redirect, other };
}

const TOKEN_PATH = "/api/accounts/oauth/token";

for (const status of [307, 308]) {
  test(`a sign-in whose token exchange is redirected (${status}) fails and sends nothing on`, async (t) => {
    const h = await redirectingHarness(t);
    Object.assign(h.redirect, { path: TOKEN_PATH, status });
    await assert.rejects(h.account.signIn(), (error) => error.code === "chatgpt_sign_in_failed" && error.message.includes(String(status)));
    assert.equal(h.redirect.asked, 1);
    assert.deepEqual(h.other.requests, []);
    assert.equal((await h.account.status()).signedIn, false);
  });

  test(`a redirected refresh (${status}) fails, sends nothing on and keeps the session`, async (t) => {
    const h = await redirectingHarness(t);
    await h.account.signIn();
    h.clock.now += 59 * 60 * 1000;
    Object.assign(h.redirect, { path: TOKEN_PATH, status });
    // What would end the session if either were taken for OpenAI's answer.
    h.redirect.body = JSON.stringify({ error: "invalid_grant" });
    h.other.answer = { status: 401, body: { error: "invalid_grant" } };
    await assert.rejects(h.account.accessToken(), (error) => error.code === "chatgpt_refresh_failed" && error.message.includes(String(status)));
    assert.equal(h.redirect.asked, 1);
    assert.deepEqual(h.other.requests, []);
    assert.equal((await h.account.status()).signedIn, true);
    h.redirect.path = null;
    assert.equal(await h.account.accessToken(), "at-2", "the stored session still refreshes");
  });

  test(`signing out with a redirected revocation (${status}) sends nothing on and reports it`, async (t) => {
    const h = await redirectingHarness(t);
    await h.account.signIn();
    Object.assign(h.redirect, { path: "/revoke", status });
    const out = await h.account.signOut();
    assert.equal(h.redirect.asked, 1);
    assert.deepEqual(h.other.requests, []);
    assert.equal(out.revoked, false);
    assert.equal(out.signedIn, false);
  });
}

test("a redirected model list fails without asking the other server, and isn't a sign-out", async (t) => {
  const h = await redirectingHarness(t);
  await h.account.signIn();
  Object.assign(h.redirect, { path: "/v1/models", status: 302 });
  h.other.answer = { status: 401, body: { detail: "Unauthorized" } };
  await assert.rejects(h.account.listModels(), (error) => error.code === "chatgpt_models_failed" && error.message.includes("302"));
  assert.equal(h.redirect.asked, 1);
  assert.deepEqual(h.other.requests, []);
  assert.equal((await h.account.status()).signedIn, true);
  h.redirect.path = null;
  assert.equal((await h.account.listModels()).length, 2);
});

for (const [what, where] of [["configuration is", "/.well-known/openid-configuration"], ["keys are", "/jwks"]]) {
  test(`a sign-in whose OpenID ${what} redirected fails without asking the other server`, async (t) => {
    const h = await redirectingHarness(t);
    Object.assign(h.redirect, { path: where, status: 302 });
    await assert.rejects(h.account.signIn(), (error) => error.code === "chatgpt_sign_in_failed" && error.message.includes("302"));
    assert.equal(h.redirect.asked, 1);
    assert.deepEqual(h.other.requests, []);
    assert.equal((await h.account.status()).signedIn, false);
  });
}
