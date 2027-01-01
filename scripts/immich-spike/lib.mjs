// Tiny Immich client for the phase-0 spike. fetch only, no SDK (it is AGPL).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const BASE = process.env.IMMICH_URL || "http://127.0.0.1:2283/api";

// Test account, asset ids and downloaded images live outside the repository.
export const DATA = process.env.IMMICH_SPIKE_DIR || path.join(os.tmpdir(), "immich-spike");
fs.mkdirSync(DATA, { recursive: true });
export const CREDS = path.join(DATA, "creds.json");
export const IDS = path.join(DATA, "ids.json");

export function creds() {
  return JSON.parse(fs.readFileSync(CREDS, "utf8"));
}

// Every login is a new session, and sync checkpoints belong to the session:
// a new session means the next sync sends the whole library again.
export async function login() {
  const c = creds();
  const { accessToken } = await api("POST", "/auth/login", { body: { email: c.email, password: c.password } });
  return accessToken;
}

export async function api(method, route, { token, apiKey, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (apiKey) h["x-api-key"] = apiKey;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    h["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + route, { method, headers: h, body: payload });
  if (raw) return res;
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const err = new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function sha1File(file) {
  return crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex");
}

export async function upload(file, { token, apiKey, checksum } = {}) {
  const stat = fs.statSync(file);
  const form = new FormData();
  form.append("assetData", new Blob([fs.readFileSync(file)]), path.basename(file));
  form.append("filename", path.basename(file));
  form.append("fileCreatedAt", stat.mtime.toISOString());
  form.append("fileModifiedAt", stat.mtime.toISOString());
  const headers = checksum ? { "x-immich-checksum": checksum } : {};
  return api("POST", "/assets", { token, apiKey, body: form, headers });
}

// Read the whole sync stream once. Returns { lines, ms, bytes }.
// (A real client parses it line by line as it arrives.)
export async function syncStream(token, types, { reset = false } = {}) {
  const t0 = performance.now();
  const res = await api("POST", "/sync/stream", { token, body: { types, reset }, raw: true });
  if (!res.ok) throw new Error(`sync/stream -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  const lines = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { lines, ms: performance.now() - t0, bytes: text.length };
}

// Ack the last ack of each type, the way the mobile app does.
export async function ackAll(token, lines) {
  const last = new Map();
  for (const l of lines) if (l.ack) last.set(l.type, l.ack);
  if (!last.size) return 0;
  await api("POST", "/sync/ack", { token, body: { acks: [...last.values()] } });
  return last.size;
}

export function countByType(lines) {
  const out = {};
  for (const l of lines) out[l.type] = (out[l.type] || 0) + 1;
  return out;
}

export async function waitQueuesIdle(token, names, timeoutMs = 300000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const qs = await api("GET", "/queues", { token });
    const busy = qs.filter((q) => names.includes(q.name)).filter((q) => {
      const s = q.statistics || {};
      return (s.active || 0) + (s.waiting || 0) + (s.delayed || 0) > 0;
    });
    if (!busy.length) return Date.now() - t0;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("queues still busy");
}
