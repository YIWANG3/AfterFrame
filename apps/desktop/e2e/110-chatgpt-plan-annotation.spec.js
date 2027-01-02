// AI annotation on the user's ChatGPT plan (electron/chatgptAccount.js and
// the sidecar's call_chatgpt): sign in from Settings → AI, annotate a batch,
// stop at the plan's usage limit with the photos done so far kept, sign out.
//
// OpenAI is a stand-in served here (AFTERFRAME_CHATGPT_AUTH_URL / _API_URL):
// the authorize endpoint answers at once with a redirect back to the app's
// loopback callback, as the browser would after the user approved, and the
// app's shell.openExternal is replaced by a fetch that follows it. The ID
// token is signed with a key this spec publishes, so the app's signature
// check runs for real.

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const CAPTION = "A photo the plan looked at";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

function fakeOpenAI() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "e2e", alg: "RS256", use: "sig" };
  const s = {
    authorizations: [],
    revoked: [],
    responses: [],
    codes: new Map(),
    issued: 0,
    limitAfter: Infinity, // Responses requests answered before the plan "runs out"
    modelsMovedTo: null, // where the model list redirects to, when it does
  };
  let base = "";

  const idToken = (clientId, nonce) => {
    const now = Math.floor(Date.now() / 1000);
    const head = Buffer.from(JSON.stringify({ alg: "RS256", kid: "e2e" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ iss: base, aud: clientId, sub: "e2e-user", email: "plan@example.com", nonce, iat: now, exp: now + 3600 })).toString("base64url");
    return `${head}.${body}.${crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
  };
  const sse = (res, events) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const url = new URL(req.url, base);
      const json = (body, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const form = () => Object.fromEntries(new URLSearchParams(raw));
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /api/accounts/authorize") {
        const p = Object.fromEntries(url.searchParams);
        s.authorizations.push(p);
        const clientId = p.client_id === "dynamic_agent_client" ? "oaiapp_e2e" : p.client_id;
        const code = crypto.randomUUID();
        s.codes.set(code, { clientId, nonce: p.nonce, challenge: p.code_challenge });
        const back = new URL(p.redirect_uri);
        back.searchParams.set("code", code);
        back.searchParams.set("state", p.state);
        back.searchParams.set("scope", SCOPES);
        if (p.client_id === "dynamic_agent_client") back.searchParams.set("client_id", clientId);
        res.writeHead(302, { location: back.toString() });
        res.end();
      } else if (route === "GET /.well-known/openid-configuration") {
        json({ issuer: base, jwks_uri: `${base}/jwks`, revocation_endpoint: `${base}/revoke` });
      } else if (route === "GET /jwks") {
        json({ keys: [jwk] });
      } else if (route === "POST /api/accounts/oauth/token") {
        const f = form();
        const grant = s.codes.get(f.code);
        const challenge = crypto.createHash("sha256").update(f.code_verifier || "").digest("base64url");
        if (f.grant_type !== "authorization_code" || !grant || grant.challenge !== challenge || grant.clientId !== f.client_id) {
          json({ error: "invalid_grant" }, 400);
          return;
        }
        s.issued += 1;
        json({ access_token: `at-${s.issued}`, refresh_token: `rt-${s.issued}`, id_token: idToken(f.client_id, grant.nonce), expires_in: 3600, scope: SCOPES, token_type: "Bearer" });
      } else if (route === "POST /revoke") {
        s.revoked.push(form());
        res.writeHead(200);
        res.end();
      } else if (route === "GET /v1/models" && s.modelsMovedTo) {
        res.writeHead(302, { location: s.modelsMovedTo });
        res.end();
      } else if (route === "GET /v1/models") {
        json({
          models: [
            { slug: "gpt-quick", display_name: "GPT Quick", description: "Fast, go-to model", visibility: "list", input_modalities: ["text", "image"] },
            { slug: "gpt-eye", display_name: "GPT Eye", description: "Excels at visual understanding", visibility: "list", input_modalities: ["text", "image"] },
          ],
        });
      } else if (route === "POST /v1/responses") {
        const body = JSON.parse(raw);
        s.responses.push({ auth: req.headers.authorization, body });
        if (s.responses.length > s.limitAfter) {
          json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "Plan usage limit reached" } }, 429);
          return;
        }
        const text = JSON.stringify({ caption: CAPTION, tags: ["plan-e2e"] });
        sse(res, [
          { type: "response.created", response: { id: "r" } },
          { type: "response.output_text.delta", delta: text.slice(0, 10) },
          { type: "response.output_text.delta", delta: text.slice(10) },
          { type: "response.completed", response: { id: "r", usage: { input_tokens: 500, output_tokens: 100 } } },
        ]);
      } else {
        json({ error: `no route ${route}` }, 404);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, state: s, base });
    });
  });
}

test.describe("annotating on the ChatGPT plan", () => {
  let ctx;
  let openai;
  const mw = (fn, arg) => ctx.window.evaluate(fn, arg);

  test.beforeAll(async () => {
    openai = await fakeOpenAI();
    ctx = await launchApp({
      testName: "chatgpt-plan",
      env: { AFTERFRAME_CHATGPT_AUTH_URL: openai.base, AFTERFRAME_CHATGPT_API_URL: `${openai.base}/v1` },
    });
    // The system browser: it goes to OpenAI and follows the redirect home.
    await ctx.app.evaluate(({ shell }) => {
      shell.openExternal = async (url) => { await fetch(url); };
    });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    openai?.server.close();
  });

  async function openProviders() {
    await ctx.window.keyboard.press("ControlOrMeta+,");
    await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
    await expect(ctx.window.getByText("Auto-annotation providers")).toBeVisible({ timeout: 5_000 });
  }

  // The toolbar's + menu → AI Annotation → Re-annotate All, as a user starts a batch
  // (the renderer follows the jobs it starts: their end is what raises the toast).
  async function reviewAll() {
    await ctx.window.locator(".app-toolbar button").first().click();
    await ctx.window.getByRole("button", { name: "Re-annotate All" }).click();
  }

  const latestJob = () => mw(() => window.mediaWorkspace.getAnnotationJobStatus());

  const settingsOnDisk = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ctx.userDataDir, "afterframe", "settings.json"), "utf8"));
    } catch {
      return {}; // not written yet
    }
  };

  // What the first test sets up through Settings, done through the API when
  // it is missing: a retry runs in a fresh app (beforeAll again) where the
  // first test, already passed, does not run again.
  async function ensurePlanProvider() {
    if (!(await mw(() => window.mediaWorkspace.getChatgptStatus())).signedIn) {
      expect((await mw(() => window.mediaWorkspace.signInChatgpt())).ok).toBe(true);
    }
    const settings = await mw(() => window.mediaWorkspace.getAnnotationSettings());
    if (settings.providers?.some((p) => p.type === "chatgpt")) return;
    await mw(() => window.mediaWorkspace.saveAnnotationSettings({
      providers: [{ id: "plan", name: "ChatGPT", type: "chatgpt", baseUrl: "", model: "gpt-eye" }],
      activeProviderId: "plan",
    }));
    await mw(() => window.dispatchEvent(new CustomEvent("annotation-settings:changed", { detail: { hasProvider: true } })));
  }

  // The batch after `previous` (a job id, or null), once it has ended.
  async function waitForAnnotationJob(previous) {
    await expect.poll(async () => {
      const job = await latestJob();
      return job.jobId && job.jobId !== previous ? job.status : "not started";
    }, { timeout: 60_000, intervals: [250] }).toMatch(/^(succeeded|failed|cancelled)$/);
    return latestJob();
  }

  test("Settings signs in with ChatGPT, registers AfterFrame and picks the visual model", async () => {
    await openProviders();
    await ctx.window.getByRole("button", { name: "Add new provider" }).click();
    const editor = ctx.window.locator('[data-layer="overlayTop"]').filter({ hasText: "New Provider" }).last();
    await editor.getByLabel("API key").fill("discarded-draft");
    await editor.getByRole("combobox").first().selectOption("chatgpt");
    await expect(editor.getByLabel("API key")).toHaveCount(0);
    await expect(editor.getByRole("button", { name: "Save and use" })).toBeDisabled();
    await editor.getByRole("button", { name: "Continue with ChatGPT" }).click();
    await expect(editor.getByTestId("chatgpt-account")).toHaveText("Signed in as plan@example.com", { timeout: 15_000 });
    // The account's own list, the one that describes itself as visual chosen.
    await expect(editor.getByRole("combobox").last()).toHaveValue("gpt-eye", { timeout: 10_000 });

    const auth = openai.state.authorizations.at(-1);
    expect(auth.client_id).toBe("dynamic_agent_client");
    expect(auth.agent_name_hint).toBe("AfterFrame");
    expect(auth.ext_agent_host_id).toMatch(/^urn:uuid:/);
    expect(auth.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(auth.code_challenge_method).toBe("S256");

    await editor.getByRole("button", { name: "Save and use" }).click();
    await expect(ctx.window.getByText("ChatGPT · gpt-eye")).toBeVisible();
    // The editor closes once the main process has the provider written down
    // (the next test starts a batch straight away), and settings.json has it.
    await expect(editor).toHaveCount(0);
    await expect.poll(() => settingsOnDisk().aiAnnotation?.providers?.map((p) => `${p.type}:${p.model}`)).toEqual(["chatgpt:gpt-eye"]);
    expect(Object.keys(settingsOnDisk().aiProviders).filter((k) => k.startsWith("annotation:"))).toHaveLength(0);
    // No key and no token in settings.json in the clear; the registration is there.
    const settings = JSON.stringify(settingsOnDisk());
    expect(settings).not.toContain(`at-${openai.state.issued}`);
    expect(settings).not.toContain(`rt-${openai.state.issued}`);
    expect(settingsOnDisk().chatgptAccount.clientId).toBe("oaiapp_e2e");
    await ctx.window.keyboard.press("Escape");
  });

  test("a batch runs on the plan: Responses API, streamed, nothing stored at OpenAI", async () => {
    await ensurePlanProvider();
    openai.state.responses.length = 0;
    const count = await mw(() => window.mediaWorkspace.countAnnotationTargets({ onlyMissing: true }).then((r) => r.count));
    expect(count).toBeGreaterThan(1);
    await mw(() => window.mediaWorkspace.startAnnotationJob({ scope: "all", onlyMissing: true }));
    const job = await waitForAnnotationJob(null);
    expect(job.status).toBe("succeeded");
    expect(job.result.succeeded).toBe(count);
    expect(openai.state.responses).toHaveLength(count);

    const { auth, body } = openai.state.responses[0];
    expect(auth).toBe(`Bearer at-${openai.state.issued}`);
    expect(body.model).toBe("gpt-eye");
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(typeof body.instructions).toBe("string");
    expect(body.input[0].content[0].type).toBe("input_image");
    expect(body.input[0].content[0].image_url).toMatch(/^data:image\/jpeg;base64,/);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("max_output_tokens");

    const captions = await mw(() => window.mediaWorkspace.countAnnotationTargets({ onlyMissing: true }).then((r) => r.count));
    expect(captions).toBe(0);
  });

  test("the plan's usage limit stops the batch at once and says so", async () => {
    await ensurePlanProvider();
    await mw(() => window.mediaWorkspace.saveAnnotationSettings({ maxWorkers: 1 }));
    openai.state.responses.length = 0;
    openai.state.limitAfter = 1;
    const previous = await latestJob();
    // jobs.created_at has one-second resolution and "latest" orders by it, so
    // a batch started in the second the last one was would be ambiguous.
    if (previous.createdAt) {
      await expect.poll(() => Date.now() - Date.parse(`${previous.createdAt.replace(" ", "T")}Z`), { intervals: [100] }).toBeGreaterThan(1100);
    }
    await reviewAll();
    await ctx.window.getByTestId("annotation-consent").getByRole("button", { name: /^Annotate [0-9]+$/ }).click();
    const job = await waitForAnnotationJob(previous.jobId);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("chatgpt_usage_limit");
    // One answered, one refused, and nothing after it.
    expect(openai.state.responses).toHaveLength(2);
    await expect(ctx.window.getByText(/used up its share of your ChatGPT plan/)).toBeVisible({ timeout: 10_000 });
    openai.state.limitAfter = Infinity;
  });

  test("the Inspector's Analyze Again runs one photo on the plan", async () => {
    await ensurePlanProvider();
    openai.state.limitAfter = Infinity;
    const before = openai.state.responses.length;
    await galleryCards(ctx.window).first().click();
    // Analyze Again after the batches; Annotate with AI in a fresh app after a retry.
    // Asked about as the first time, whichever tests ran before in this app.
    await mw(() => localStorage.removeItem("afterframe.pref.annotation.confirmedServices"));
    await ctx.window.getByRole("button", { name: /^(Analyze again|Annotate with AI)$/ }).first().click();
    await ctx.window.getByTestId("annotation-consent").getByRole("button", { name: "Annotate", exact: true }).click();
    await expect(ctx.window.getByText("AI annotation saved.")).toBeVisible({ timeout: 15_000 });
    expect(openai.state.responses).toHaveLength(before + 1);
    expect(openai.state.responses.at(-1).body.model).toBe("gpt-eye");
  });

  test("a redirected model list fails without asking the other server, and the account stays signed in", async () => {
    await ensurePlanProvider();
    // Followed, this answer would read as signed out.
    const asked = [];
    const other = http.createServer((req, res) => { asked.push(req.url); res.writeHead(401).end(); });
    await new Promise((resolve) => { other.listen(0, "127.0.0.1", resolve); });
    openai.state.modelsMovedTo = `http://127.0.0.1:${other.address().port}/models`;
    try {
      await openProviders();
      await ctx.window.getByRole("button", { name: "Edit" }).first().click();
      const editor = ctx.window.locator('[data-layer="overlayTop"]').filter({ hasText: "Edit Provider" }).last();
      const failed = editor.getByText("Couldn’t load the models your ChatGPT plan offers.");
      await expect(failed).toBeVisible({ timeout: 10_000 });
      await expect(editor.getByTestId("chatgpt-account")).toHaveText("Signed in as plan@example.com");
      expect(asked).toEqual([]);

      openai.state.modelsMovedTo = null;
      await editor.getByRole("button", { name: "Fetch model list" }).click();
      await expect(editor.getByRole("combobox").last()).toHaveValue("gpt-eye", { timeout: 10_000 });
      await expect(failed).toHaveCount(0);
      await editor.getByRole("button", { name: "Cancel" }).click();
      await ctx.window.keyboard.press("Escape");
    } finally {
      openai.state.modelsMovedTo = null;
      other.close();
    }
  });

  test("signing out revokes the session and annotation asks to sign in again", async () => {
    await ensurePlanProvider();
    await openProviders();
    await ctx.window.getByRole("button", { name: "Edit" }).first().click();
    const editor = ctx.window.locator('[data-layer="overlayTop"]').filter({ hasText: "Edit Provider" }).last();
    await editor.getByRole("button", { name: "Sign Out" }).click();
    await expect(editor.getByRole("button", { name: "Continue with ChatGPT" })).toBeVisible();
    expect(openai.state.revoked.at(-1)).toEqual({ token: `rt-${openai.state.issued}`, token_type_hint: "refresh_token", client_id: "oaiapp_e2e" });
    await editor.getByRole("button", { name: "Cancel" }).click();
    await ctx.window.keyboard.press("Escape");

    const before = openai.state.responses.length;
    await reviewAll();
    await expect(ctx.window.getByTestId("annotation-consent").getByRole("button", { name: /^Annotate/ })).toHaveCount(0);
    await expect(ctx.window.getByText("Signed out of ChatGPT. Sign in again in Settings → AI.")).toBeVisible({ timeout: 10_000 });
    expect(openai.state.responses).toHaveLength(before);
    // Signing out took the running batches' token files with it.
    const dir = path.join(ctx.userDataDir, "chatgpt");
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });
});
