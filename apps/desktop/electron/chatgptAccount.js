// The user's ChatGPT account, so AI annotation can run on their ChatGPT plan
// instead of an API key: "Sign in with ChatGPT" with plan usage, OpenAI's
// self-serve flow for open-source, locally run apps
// (developers.openai.com/siwc/token-sharing-open-source).
//
// What lives where:
//   settings.json  chatgptAccount { hostId, clientId, email, subject }, none of
//                  it secret. hostId names this machine to OpenAI (one per
//                  host, which is why it is not in the settings export);
//                  clientId is the registration OpenAI issued at the first
//                  sign-in, reused for later ones on the same account.
//   token store    "chatgpt" (./tokens.js, keychain-encrypted): the token set.
//   userData/chatgpt/job-<id>.token
//                  the access token alone (0600) while a batch runs: the
//                  sidecar re-reads it before every photo and this module
//                  rewrites it well before the hour-long token expires.
// Only this module refreshes: refresh tokens rotate, so a second refresher
// would invalidate the first. The sidecar never sees the refresh token.
//
// AFTERFRAME_CHATGPT_AUTH_URL / AFTERFRAME_CHATGPT_API_URL point both halves
// at a stand-in (the e2e spec's fake OpenAI).

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const DEFAULT_AUTH_BASE = "https://auth.openai.com";
const DEFAULT_API_BASE = "https://api.openai.com/v1";
// The resource the tokens are for; the same whichever host serves it.
const RESOURCE = "https://api.openai.com/v1";
const SCOPES = ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"];
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const AGENT_NAME = "AfterFrame";
const CALLBACK_PATH = "/auth/callback";
const PREFERRED_PORT = 1455;
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
const TOKEN_NS = "chatgpt";
// An ordinary caller gets a token with at least this long left.
const REFRESH_MARGIN_S = 5 * 60;
// A running batch's token file always holds one with at least this long left.
const JOB_TOKEN_MARGIN_S = 20 * 60;
const JOB_TOKEN_TICK_MS = 60 * 1000;
// Refresh answers that mean the session is over (OpenAI's list); anything
// else is a passing failure and keeps the tokens.
const TERMINAL_REFRESH_ERRORS = new Set([
  "invalid_grant", "invalid_refresh_token", "token_expired",
  "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused",
]);

class ChatgptError extends Error {
  // code: what the renderer shows a sentence for (annotation.json chatgpt.errors.*)
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");
const decodeSegment = (segment) => JSON.parse(Buffer.from(segment, "base64url").toString("utf-8"));
const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function refreshErrorCode(body) {
  if (!body || typeof body !== "object") return null;
  if (typeof body.error === "string") return body.error;
  if (body.error && typeof body.error === "object") return body.error.code || null;
  return body.code || null;
}

function writePrivateFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.off("listening", onListening); reject(err); };
    const onListening = () => { server.off("error", onError); resolve(server.address().port); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

/**
 * @param {object} deps
 * @param {{ openExternal: (url: string) => Promise<void> }} deps.shell  read at call time (e2e replaces openExternal)
 * @param {object} deps.tokens  ./tokens.js store
 * @param {() => object} deps.readAppSettings
 * @param {(fn: (s: object) => object) => Promise<void>} deps.updateAppSettings
 * @param {string} deps.userDataDir
 * @param {(key: string) => string} [deps.translate]  main-process t() for the browser's callback page
 */
function createChatgptAccount({
  shell, tokens, readAppSettings, updateAppSettings, userDataDir,
  translate = (key) => key, env = process.env, fetchImpl = (...args) => fetch(...args), now = () => Date.now(),
}) {
  const authBase = String(env.AFTERFRAME_CHATGPT_AUTH_URL || DEFAULT_AUTH_BASE).replace(/\/+$/, "");
  const apiBase = String(env.AFTERFRAME_CHATGPT_API_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  const jobDir = path.join(userDataDir, "chatgpt");

  // ── stored state ──────────────────────────────────────────────────────
  const account = () => readAppSettings()?.chatgptAccount || {};
  const saveAccount = (patch) => updateAppSettings((s) => ({
    ...s, chatgptAccount: { ...(s?.chatgptAccount || {}), ...patch },
  }));

  async function hostId() {
    const existing = account().hostId;
    if (existing) return existing;
    const id = `urn:uuid:${crypto.randomUUID()}`;
    await saveAccount({ hostId: id });
    return id;
  }

  async function readTokens() {
    const stored = await tokens.getStoredProviderConfigWithMigration(TOKEN_NS);
    if (!stored?.token) return null;
    try { return JSON.parse(stored.token); } catch { return null; }
  }
  const writeTokens = (set) => tokens.setStoredProviderConfig(TOKEN_NS, { token: JSON.stringify(set) });

  function tokenSet(body, scopes, previous) {
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token || previous?.refreshToken || null,
      idToken: body.id_token || previous?.idToken || null,
      expiresAt: now() + (Number(body.expires_in) || 3600) * 1000,
      scopes,
    };
  }

  // ── OpenAI endpoints ──────────────────────────────────────────────────
  // None of them redirects, and what these requests carry is for the address
  // they name. So a redirect is not followed: its 3xx comes back as the
  // answer, which is not ok, and fails like any other status.
  const request = (url, init) => fetchImpl(url, { ...init, redirect: "manual" });

  let discovery = null;
  async function openidConfig() {
    if (discovery) return discovery;
    const res = await request(`${authBase}/.well-known/openid-configuration`);
    if (!res.ok) throw new ChatgptError("chatgpt_sign_in_failed", `openid-configuration HTTP ${res.status}`);
    discovery = await res.json();
    return discovery;
  }

  async function tokenRequest(fields) {
    const res = await request(`${authBase}/api/accounts/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(fields).toString(),
    });
    // What comes with a redirect says nothing about the session: not read.
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, body: null };
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, body };
  }

  // Signature against OpenAI's published keys, then issuer, audience,
  // expiry and the nonce this attempt sent.
  async function verifyIdToken(idToken, { clientId, nonce }) {
    const [h, p, s] = String(idToken || "").split(".");
    if (!h || !p || !s) throw new ChatgptError("chatgpt_sign_in_failed", "no ID token");
    const header = decodeSegment(h);
    const claims = decodeSegment(p);
    if (header.alg !== "RS256") throw new ChatgptError("chatgpt_sign_in_failed", `ID token alg ${header.alg}`);
    const config = await openidConfig();
    const jwksRes = await request(config.jwks_uri);
    if (!jwksRes.ok) throw new ChatgptError("chatgpt_sign_in_failed", `jwks HTTP ${jwksRes.status}`);
    const keys = (await jwksRes.json())?.keys || [];
    const jwk = keys.find((k) => k.kid === header.kid) || (keys.length === 1 ? keys[0] : null);
    if (!jwk) throw new ChatgptError("chatgpt_sign_in_failed", "ID token key not published");
    const valid = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(s, "base64url"));
    if (!valid) throw new ChatgptError("chatgpt_sign_in_failed", "ID token signature");
    if (claims.iss !== config.issuer) throw new ChatgptError("chatgpt_sign_in_failed", "ID token issuer");
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audience.includes(clientId)) throw new ChatgptError("chatgpt_sign_in_failed", "ID token audience");
    if (!(Number(claims.exp) * 1000 > now() - 60_000)) throw new ChatgptError("chatgpt_sign_in_failed", "ID token expired");
    if (claims.nonce !== nonce) throw new ChatgptError("chatgpt_sign_in_failed", "ID token nonce");
    return claims;
  }

  // ── status ────────────────────────────────────────────────────────────
  let pending = null; // the sign-in waiting on the browser: { cancel(error) }

  async function status() {
    const set = await readTokens();
    const signedIn = !!set?.accessToken;
    return {
      signedIn,
      email: signedIn ? account().email || null : null,
      planUsage: signedIn && Array.isArray(set.scopes) && set.scopes.includes(PLAN_SCOPE),
      signingIn: !!pending,
    };
  }

  // ── sign in ───────────────────────────────────────────────────────────
  function callbackPage(kind) {
    const text = translate(`dialog.chatgptCallback${kind}`);
    return `<!doctype html><meta charset="utf-8"><title>AfterFrame</title>
<meta name="color-scheme" content="light dark">
<body style="margin:0;height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif">
<p style="max-width:420px;padding:0 24px;text-align:center">${escapeHtml(text)}</p></body>`;
  }

  async function signIn() {
    pending?.cancel(new ChatgptError("chatgpt_sign_in_cancelled"));
    const record = account();
    const previous = await readTokens();
    const host = await hostId();
    const state = b64url(crypto.randomBytes(24));
    const nonce = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());

    const server = http.createServer();
    let port;
    try {
      port = await listen(server, PREFERRED_PORT);
    } catch {
      port = await listen(server, 0); // 1455 taken (Codex's own login, say): any port works
    }
    const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
    // A returning account reuses its registration; a new one registers.
    const returning = !!record.clientId;
    const params = new URLSearchParams({
      response_type: "code",
      client_id: returning ? record.clientId : "dynamic_agent_client",
      redirect_uri: redirectUri,
      scope: SCOPES.join(" "),
      resource: RESOURCE,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: challenge,
      ext_agent_host_id: host,
    });
    if (returning) {
      if (previous?.idToken) params.set("id_token_hint", previous.idToken);
      if (record.email) params.set("login_hint", record.email);
      // Signed in once without allowing plan use: ask again, or the
      // consent screen is skipped and the same scopes come back.
      if (previous?.accessToken && !previous.scopes?.includes(PLAN_SCOPE)) params.set("prompt", "consent");
    } else {
      params.set("agent_name_hint", AGENT_NAME);
    }

    // This attempt, so a newer one's state is never cleared by this one's end.
    const attempt = { cancel: () => {} };
    let timer = null;
    const callback = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new ChatgptError("chatgpt_sign_in_timeout")), SIGN_IN_TIMEOUT_MS);
      attempt.cancel = (error) => { clearTimeout(timer); reject(error); };
      server.on("request", (req, res) => {
        const url = new URL(req.url, redirectUri);
        if (url.pathname !== CALLBACK_PATH) {
          res.writeHead(404).end();
          return;
        }
        const query = Object.fromEntries(url.searchParams);
        // Not this attempt's answer (a stale tab, a forged link): keep waiting.
        if (query.state !== state) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end(callbackPage("Failed"));
          return;
        }
        const kind = query.error === "access_denied" ? "Declined" : query.error || !query.code ? "Failed" : "Done";
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(callbackPage(kind));
        clearTimeout(timer);
        resolve(query);
      });
    });
    // Rejected later with nobody awaiting it (the browser failed to open): not unhandled.
    callback.catch(() => {});
    pending = attempt;

    try {
      await shell.openExternal(`${authBase}/api/accounts/authorize?${params}`);
      const query = await callback;
      if (query.error) {
        throw new ChatgptError(query.error === "access_denied" ? "chatgpt_declined" : "chatgpt_sign_in_failed", query.error_description || query.error);
      }
      let clientId = record.clientId;
      if (returning) {
        if (query.client_id && query.client_id !== record.clientId) {
          throw new ChatgptError("chatgpt_sign_in_failed", "the callback named another registration");
        }
      } else {
        clientId = query.client_id;
        if (!clientId || clientId === "dynamic_agent_client") throw new ChatgptError("chatgpt_sign_in_failed", "registration incomplete");
      }
      if (!query.code) throw new ChatgptError("chatgpt_sign_in_failed", "no authorization code");

      const exchange = await tokenRequest({
        grant_type: "authorization_code",
        client_id: clientId,
        code: query.code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        resource: RESOURCE,
      });
      if (!exchange.ok || !exchange.body?.access_token) {
        throw new ChatgptError("chatgpt_sign_in_failed", `token exchange HTTP ${exchange.status} ${refreshErrorCode(exchange.body) || ""}`.trim());
      }
      const claims = await verifyIdToken(exchange.body.id_token, { clientId, nonce });
      if (returning && record.subject && claims.sub !== record.subject) {
        throw new ChatgptError("chatgpt_sign_in_failed", "a different ChatGPT account signed in");
      }
      const scopes = String(exchange.body.scope || query.scope || "").split(/\s+/).filter(Boolean);
      await writeTokens(tokenSet(exchange.body, scopes, null));
      await saveAccount({ clientId, email: claims.email || null, subject: claims.sub });
      if (pending === attempt) pending = null;
      const next = await status();
      if (!next.planUsage) throw new ChatgptError("chatgpt_no_plan_permission");
      return next;
    } finally {
      clearTimeout(timer);
      if (pending === attempt) pending = null;
      server.close();
    }
  }

  function cancelSignIn() {
    pending?.cancel(new ChatgptError("chatgpt_sign_in_cancelled"));
  }

  // ── tokens for callers ────────────────────────────────────────────────
  let refreshing = null;

  async function refresh(set) {
    const clientId = account().clientId;
    if (!clientId || !set.refreshToken) throw new ChatgptError("chatgpt_signed_out");
    const res = await tokenRequest({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: set.refreshToken,
      resource: RESOURCE,
    });
    if (!res.ok || !res.body?.access_token) {
      const code = refreshErrorCode(res.body);
      if (TERMINAL_REFRESH_ERRORS.has(code) || res.status === 401) {
        // Keep the ID token: the next sign-in passes it as id_token_hint.
        await writeTokens({ idToken: set.idToken || null, scopes: [] });
        throw new ChatgptError("chatgpt_signed_out", code || `refresh HTTP ${res.status}`);
      }
      throw new ChatgptError("chatgpt_refresh_failed", `refresh HTTP ${res.status} ${code || ""}`.trim());
    }
    const scopes = res.body.scope ? String(res.body.scope).split(/\s+/).filter(Boolean) : set.scopes;
    const next = tokenSet(res.body, scopes, set);
    await writeTokens(next);
    return next;
  }

  // A plan-usage access token with at least `minValiditySec` left,
  // refreshed (once, however many callers wait) when it has less.
  async function accessToken({ minValiditySec = REFRESH_MARGIN_S } = {}) {
    const set = await readTokens();
    if (!set?.accessToken) throw new ChatgptError("chatgpt_signed_out");
    if (!Array.isArray(set.scopes) || !set.scopes.includes(PLAN_SCOPE)) throw new ChatgptError("chatgpt_no_plan_permission");
    if (Number(set.expiresAt) - now() > minValiditySec * 1000) return set.accessToken;
    if (!refreshing) refreshing = refresh(set).finally(() => { refreshing = null; });
    return (await refreshing).accessToken;
  }

  // The models this account may use for photos, in OpenAI's order. One is
  // marked preferred: the first that describes itself as visual, else the first.
  async function listModels() {
    const token = await accessToken();
    const res = await request(`${apiBase}/models`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 401) throw new ChatgptError("chatgpt_signed_out", "models HTTP 401");
    if (!res.ok) throw new ChatgptError("chatgpt_models_failed", `models HTTP ${res.status}`);
    const body = await res.json();
    const raw = Array.isArray(body?.models) ? body.models : Array.isArray(body?.data) ? body.data : [];
    const models = raw
      .filter((m) => (m.visibility ?? "list") === "list")
      .filter((m) => !Array.isArray(m.input_modalities) || m.input_modalities.includes("image"))
      .map((m) => ({ id: m.slug || m.id, label: m.display_name || m.slug || m.id, description: m.description || "" }));
    const preferred = models.find((m) => /visual/i.test(m.description)) || models[0];
    return models.map((m) => ({ ...m, preferred: m === preferred }));
  }

  // ── a running batch's token file ──────────────────────────────────────
  const keepers = new Map(); // jobId → { stop }

  const jobTokenPath = (jobId) => path.join(jobDir, `job-${String(jobId).replace(/[^\w-]/g, "_")}.token`);

  function keepJobToken(jobId, file, isRunning) {
    keepers.get(jobId)?.stop();
    let written = null;
    const stop = () => {
      clearInterval(timer);
      keepers.delete(jobId);
      fs.rmSync(file, { force: true });
    };
    const tick = async () => {
      try {
        if (!(await isRunning(jobId))) return stop();
        const token = await accessToken({ minValiditySec: JOB_TOKEN_MARGIN_S });
        if (token !== written) {
          writePrivateFile(file, token);
          written = token;
        }
      } catch (error) {
        // Signed out: the file goes, and the batch stops at its next photo.
        if (error?.code === "chatgpt_signed_out" || error?.code === "chatgpt_no_plan_permission") stop();
        else console.warn("[chatgpt] job token refresh:", error?.message || error);
      }
    };
    const timer = setInterval(tick, JOB_TOKEN_TICK_MS);
    timer.unref?.();
    keepers.set(jobId, { stop, tick });
    return { tick };
  }

  // Before a batch launches: a fresh token in its file, kept fresh for as
  // long as isRunning(jobId) says the job runs. Returns the file's path.
  async function startJobToken(jobId, isRunning) {
    const token = await accessToken({ minValiditySec: 2 * JOB_TOKEN_MARGIN_S });
    fs.mkdirSync(jobDir, { recursive: true, mode: 0o700 });
    const file = jobTokenPath(jobId);
    writePrivateFile(file, token);
    keepJobToken(jobId, file, isRunning);
    return file;
  }

  // Files a previous run of the app left: keep feeding a batch that still
  // runs (it outlived the window), delete the rest. Each keeper decides on
  // its first tick.
  function adoptJobTokens(isRunning) {
    let names;
    try { names = fs.readdirSync(jobDir); } catch { return; }
    for (const name of names) {
      const match = /^job-(.+)\.token$/.exec(name);
      if (match) keepJobToken(match[1], path.join(jobDir, name), isRunning);
      else if (name.endsWith(".tmp")) fs.rmSync(path.join(jobDir, name), { force: true });
    }
  }

  // ── sign out ──────────────────────────────────────────────────────────
  // Revokes the session, clears the tokens, and forgets the registration so
  // the next sign-in may pick any account. The host ID stays: same machine.
  async function signOut() {
    cancelSignIn();
    const set = await readTokens();
    const clientId = account().clientId;
    let revoked = true;
    if (set?.refreshToken && clientId) {
      try {
        const config = await openidConfig();
        const res = await request(config.revocation_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: set.refreshToken, token_type_hint: "refresh_token", client_id: clientId }).toString(),
        });
        revoked = res.ok;
      } catch {
        revoked = false;
      }
    }
    await tokens.deleteStoredProviderConfig(TOKEN_NS);
    await updateAppSettings((s) => ({ ...s, chatgptAccount: { hostId: s?.chatgptAccount?.hostId } }));
    for (const keeper of [...keepers.values()]) keeper.stop();
    return { ...(await status()), revoked };
  }

  return {
    apiBase,
    status,
    signIn,
    cancelSignIn,
    signOut,
    accessToken,
    listModels,
    startJobToken,
    adoptJobTokens,
    // Every running batch's file brought up to date now (each also does so once a minute).
    refreshJobTokens: () => Promise.all([...keepers.values()].map((keeper) => keeper.tick())),
  };
}

module.exports = { createChatgptAccount, SCOPES, RESOURCE };
