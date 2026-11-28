#!/usr/bin/env node
// Local server for Omni Design.
//
// Serves index.html and forwards the page's AI requests to Anthropic or OpenAI with the official SDKs, so API keys
// stay in environment variables instead of the browser. The page builds the request parameters itself (the same
// shapes it uses when it calls the SDKs directly); this server only adds credentials and a few guardrails.
//
//   ANTHROPIC_API_KEY=sk-ant-... npm start      # Claude
//   OPENAI_API_KEY=sk-...        npm start      # OpenAI / ChatGPT models (OPENAI_BASE_URL for compatible servers)
//
// Then open http://localhost:8787. Requires Node 22+.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024 * 1024; // board images ride along as base64
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// Credentials: the Anthropic SDK also finds `ant auth login` profiles, not only ANTHROPIC_API_KEY.
const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE ||
  existsSync(path.join(homedir(), ".config", "anthropic")));
const hasOpenAI = Boolean(process.env.OPENAI_API_KEY);
let anthropic = null;
let openai = null;
function anthropicClient() { if (!anthropic && hasAnthropic) anthropic = new Anthropic({ maxRetries: 2 }); return anthropic; }
function openaiClient() { if (!openai && hasOpenAI) openai = new OpenAI({ maxRetries: 2 }); return openai; }

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function fail(res, status, code, message) { send(res, status, { code, message }); }

// Only the page this server served may call the API: a custom header forces a CORS preflight that we never approve,
// the Origin (when present) must be ours, and the Host must be loopback to block DNS rebinding.
function trusted(req) {
  if (req.headers["x-sdi"] !== "1") return false;
  const host = req.headers.host || "";
  if (LOOPBACK.test(HOST) && !LOOPBACK.test(host)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`;
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error("Request too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { reject(Object.assign(new Error("Invalid JSON"), { status: 400 })); } });
    req.on("error", reject);
  });
}
function sdkFailure(res, e, Lib) {
  const is = (name) => Lib[name] && e instanceof Lib[name];
  if (e && e.name === "AbortError") return fail(res, 499, "cancelled", "Cancelled");
  if (is("AuthenticationError") || is("PermissionDeniedError")) return fail(res, 401, "auth", e.message);
  if (is("RateLimitError")) return fail(res, 429, "rate_limited", e.message);
  if (is("NotFoundError") || is("BadRequestError") || is("UnprocessableEntityError")) return fail(res, 400, "bad_request", e.message);
  if (is("APIConnectionError")) return fail(res, 502, "network", e.message);
  if (is("APIError")) return fail(res, e.status >= 500 ? 502 : 400, e.status >= 500 ? "unavailable" : "bad_request", e.message);
  console.error(e);
  return fail(res, 500, "unavailable", "Unexpected server error");
}
// Some OpenAI-compatible models reject reasoning_effort / response_format / max_completion_tokens: retry once without.
async function openaiCreate(client, params, signal) {
  try { return await client.chat.completions.create(params, { signal }); } catch (e) {
    const msg = String((e && e.message) || "");
    if (e && e.status === 400 && /reasoning_effort|response_format|max_completion_tokens/.test(msg)) {
      const p = { ...params };
      if (/reasoning_effort/.test(msg)) delete p.reasoning_effort;
      if (/response_format/.test(msg)) delete p.response_format;
      if (/max_completion_tokens/.test(msg)) { p.max_tokens = p.max_completion_tokens; delete p.max_completion_tokens; }
      return client.chat.completions.create(p, { signal });
    }
    throw e;
  }
}

async function handleAI(req, res) {
  const body = await readJson(req);
  const params = body && body.params;
  if (!params || typeof params !== "object" || Array.isArray(params)) return fail(res, 400, "bad_request", "Missing request parameters.");
  const p = { ...params };
  delete p.stream; // the page expects one JSON reply
  const ctl = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ctl.abort(); });
  if (body.provider === "anthropic") {
    const client = anthropicClient();
    if (!client) return fail(res, 400, "auth", "Set ANTHROPIC_API_KEY (or run `ant auth login`) before starting the server.");
    p.model = p.model || "claude-opus-5-5";
    p.max_tokens = Math.min(Number(p.max_tokens) || 16000, 32000);
    try {
      const result = await client.beta.messages.create(p, { signal: ctl.signal });
      return send(res, 200, { result });
    } catch (e) { return sdkFailure(res, e, Anthropic); }
  }
  if (body.provider === "openai") {
    const client = openaiClient();
    if (!client) return fail(res, 400, "auth", "Set OPENAI_API_KEY before starting the server.");
    try {
      const result = await openaiCreate(client, p, ctl.signal);
      return send(res, 200, { result });
    } catch (e) { return sdkFailure(res, e, OpenAI); }
  }
  return fail(res, 400, "bad_request", "Unknown provider.");
}
async function handleModels(url, res) {
  const which = url.searchParams.get("provider");
  const ids = [];
  try {
    if (which === "openai") {
      const client = openaiClient();
      if (!client) return fail(res, 400, "auth", "OPENAI_API_KEY is not set.");
      for await (const m of client.models.list()) ids.push(m.id);
    } else {
      const client = anthropicClient();
      if (!client) return fail(res, 400, "auth", "ANTHROPIC_API_KEY is not set.");
      for await (const m of client.models.list()) ids.push(m.id);
    }
  } catch (e) { return sdkFailure(res, e, which === "openai" ? OpenAI : Anthropic); }
  return send(res, 200, { models: ids.sort() });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return send(res, 200, await readFile(path.join(here, "index.html")), "text/html; charset=utf-8");
    }
    if (url.pathname.startsWith("/api/")) {
      if (!trusted(req)) return fail(res, 403, "forbidden", "Only the page served by this server can use the API.");
      if (req.method === "GET" && url.pathname === "/api/health") {
        return send(res, 200, { app: "system-design-interviewer", anthropic: hasAnthropic, openai: hasOpenAI });
      }
      if (req.method === "GET" && url.pathname === "/api/models") return await handleModels(url, res);
      if (req.method === "POST" && url.pathname === "/api/ai") return await handleAI(req, res);
    }
    if (url.pathname === "/favicon.ico") { res.writeHead(204); return res.end(); }
    return fail(res, 404, "not_found", "Not found");
  } catch (e) {
    if (e && e.status) return fail(res, e.status, "bad_request", e.message);
    console.error(e);
    return fail(res, 500, "unavailable", "Unexpected server error");
  }
});

server.listen(PORT, HOST, () => {
  const { port } = server.address();
  console.log(`Omni Design: http://${HOST === "127.0.0.1" ? "localhost" : HOST}:${port}`);
  console.log(`  Anthropic: ${hasAnthropic ? "ready" : "not configured (set ANTHROPIC_API_KEY)"}`);
  console.log(`  OpenAI:    ${hasOpenAI ? "ready" : "not configured (set OPENAI_API_KEY)"}`);
  if (!hasAnthropic && !hasOpenAI) console.log("  With no key, the page falls back to the scripted demo interviewer or keys you enter in Settings.");
});
