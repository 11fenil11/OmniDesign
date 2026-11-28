// End-to-end checks for the System Design Interviewer. Run: npm test (Node 22+, Playwright's Chromium, internet for the CDNs).
// Covers: whiteboard digest and speech heuristics, a full demo interview, the interjection scheduler, browser calls to the
// Anthropic and OpenAI SDKs (network mocked), server.js against a mock upstream, and a simulated claude.ai runtime
// (sample, dictation, tts, db, user, downloads). Screenshots land in tests/output/.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeClaudeRuntime } from "./fake-claude.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const OUT = path.join(here, "output");
const only = process.argv[2] || "";

const results = [];
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  const t0 = Date.now();
  try { await fn(); results.push(true); console.log(`ok    ${name}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`); }
  catch (e) { results.push(false); console.log(`FAIL  ${name}\n      ${(e && e.stack) || e}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, "server.js")], {
      env: { ...process.env, PORT: "0", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", OPENAI_API_KEY: "", HOME: path.join(here, "output", "home"), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", d => { out += d; const m = out.match(/http:\/\/localhost:(\d+)/); if (m) resolve({ url: `http://localhost:${m[1]}/`, child }); });
    child.stderr.on("data", d => { out += d; });
    child.on("exit", code => reject(new Error("server exited " + code + "\n" + out)));
    setTimeout(() => reject(new Error("server did not start\n" + out)), 15000);
  });
}
// A stand-in for api.anthropic.com and api.openai.com that records what it receives.
function startMockUpstream() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", d => { body += d; });
    req.on("end", () => {
      const json = body ? JSON.parse(body) : null;
      calls.push({ method: req.method, url: req.url, headers: req.headers, body: json });
      const decision = (text) => (/interview is starting now/.test(text)
        ? { action: "ask", say: "Hi, I'm Alex. Let's design a rate limiter today.", hint_level: 0, phase: "fr", notes: "Opened." }
        : { action: "answer", say: "Assume a million requests per second at peak.", hint_level: 0, phase: "fr", notes: "Gave scale." });
      res.setHeader("Content-Type", "application/json");
      if (req.url.startsWith("/v1/messages")) {
        const text = json.messages[0].content.at(-1).text;
        res.end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: json.model, content: [{ type: "text", text: JSON.stringify(decision(text)) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
      } else if (req.url.startsWith("/v1/chat/completions")) {
        const text = typeof json.messages[1].content === "string" ? json.messages[1].content : json.messages[1].content[0].text;
        res.end(JSON.stringify({ id: "chatcmpl_test", object: "chat.completion", created: 1, model: json.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(decision(text)) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
      } else if (req.url.startsWith("/v1/models")) {
        res.end(JSON.stringify({ object: "list", data: [{ id: "gpt-5.4-mini", object: "model" }, { id: "text-embedding-3-small", object: "model" }], has_more: false }));
      } else { res.statusCode = 404; res.end("{}"); }
    });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, calls, port: server.address().port })));
}

async function openApp(browser, url, { settings = {}, init, viewport = { width: 1440, height: 900 }, colorScheme = "light" } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, acceptDownloads: true });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  // Excalidraw 0.17 registers an unload listener, which current Chromium reports; it's harmless.
  page.on("console", m => { if (m.type() === "error" && !/favicon|Failed to load resource|unload is not allowed/.test(m.text())) problems.push("console: " + m.text().slice(0, 300)); });
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem("__seeded")) { localStorage.setItem("sdi.settings", JSON.stringify(s)); sessionStorage.setItem("__seeded", "1"); }
  }, { voice: "off", mic: false, ...settings });
  if (init) await page.addInitScript(init);
  await page.goto(url);
  await page.waitForFunction(() => window.SDI && window.SDI.engine.getSnapshot().platformReady, null, { timeout: 30000 });
  return { page, context, problems };
}
const feedText = (page) => page.evaluate(() => window.SDI.engine.session ? window.SDI.engine.session.transcript.map(e => `${e.role}|${e.kind}|${e.text}`).join("\n") : "");
async function waitForEntry(page, re, timeout = 15000) {
  const src = re.source, flags = re.flags;
  await page.waitForFunction(([src, flags]) => {
    const s = window.SDI.engine.session;
    return s && s.transcript.some(e => new RegExp(src, flags).test(`${e.role}|${e.kind}|${e.text}`));
  }, [src, flags], { timeout }).catch(async () => { throw new Error(`no transcript entry matching ${re}\n--- transcript ---\n${await feedText(page)}`); });
}
async function startProblem(page, title) {
  await page.locator(".qcard", { hasText: title }).getByRole("button", { name: "Start interview" }).click();
  await page.waitForSelector(".board-host .excalidraw", { timeout: 30000 });
  await page.waitForFunction(() => window.SDI.engine.boardApi, null, { timeout: 30000 });
}
async function addBoard(page) {
  await page.evaluate(() => {
    const api = window.SDI.engine.boardApi;
    const els = ExcalidrawLib.convertToExcalidrawElements([
      { type: "rectangle", id: "c", x: 0, y: 0, width: 150, height: 70, label: { text: "Client" } },
      { type: "rectangle", id: "g", x: 260, y: 0, width: 170, height: 70, label: { text: "API Gateway" } },
      { type: "diamond", id: "rl", x: 540, y: -10, width: 150, height: 90, label: { text: "Rate Limiter" } },
      { type: "ellipse", id: "r", x: 800, y: 0, width: 150, height: 70, label: { text: "Redis" } },
      { type: "arrow", x: 150, y: 35, start: { id: "c" }, end: { id: "g" }, label: { text: "HTTPS" } },
      { type: "arrow", x: 430, y: 35, start: { id: "g" }, end: { id: "rl" } },
      { type: "arrow", x: 690, y: 35, start: { id: "rl" }, end: { id: "r" }, label: { text: "INCR + EXPIRE" } },
      { type: "text", x: 0, y: 200, text: "Token bucket per API key, 100 req/min" },
    ]);
    api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...els] });
  });
  await page.waitForFunction(() => window.SDI.engine.currentDigest().text.includes("Rate Limiter"), null, { timeout: 5000 });
}
async function endInterview(page) {
  await page.getByRole("button", { name: "End interview" }).click();
  await page.getByRole("button", { name: "End and get feedback" }).click();
  await page.waitForSelector(".report", { timeout: 10000 });
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const plain = await startServer();

await test("digest, diff and speech heuristics", async () => {
  const { page, context, problems } = await openApp(browser, plain.url);
  const r = await page.evaluate(() => {
    const { digestBoard, diffDigest, detectPhaseIntent, looksAddressed, anthropicParams, openaiParams, PHASES } = window.SDI;
    const els = ExcalidrawLib.convertToExcalidrawElements([
      { type: "rectangle", id: "api", x: 0, y: 0, width: 160, height: 80, label: { text: "API Gateway" } },
      { type: "ellipse", id: "redis", x: 400, y: 0, width: 140, height: 80, label: { text: "Redis" } },
      { type: "arrow", x: 160, y: 40, label: { text: "INCR" }, start: { id: "api" }, end: { id: "redis" } },
      { type: "rectangle", id: "db", x: 400, y: 300, width: 160, height: 80 },
      { type: "text", x: 430, y: 320, text: "Postgres" },
      { type: "arrow", x: 80, y: 80, points: [[0, 0], [380, 260]] },
      { type: "text", x: 0, y: 600, text: "FR: users can shorten URLs" },
    ]);
    const d = digestBoard(els);
    const more = ExcalidrawLib.convertToExcalidrawElements([{ type: "rectangle", x: 0, y: 900, width: 120, height: 60, label: { text: "Kafka" } }]);
    const d2 = digestBoard([...els, ...more]);
    const phase = (t) => { const i = detectPhaseIntent(t); return i == null ? null : PHASES[i].id; };
    const ap = anthropicParams({ anthropicModel: "claude-opus-5-5", liveEffort: "low", deepEffort: "high" }, { system: "S", user: "U", images: [{ mediaType: "image/png", base64: "AAA" }], schema: { type: "object" }, deep: false });
    const ah = anthropicParams({ anthropicModel: "claude-haiku-5-5", liveEffort: "low" }, { system: "S", user: "U", images: [], deep: false });
    const op = openaiParams({ openaiModel: "gpt-5.4-mini" }, { system: "S", user: "U", images: [], schema: {}, deep: false });
    const o4 = openaiParams({ openaiModel: "gpt-4o-mini" }, { system: "S", user: "U", images: [], schema: {}, deep: true });
    return {
      text: d.text, diff: diffDigest(d, d2), same: diffDigest(d, digestBoard(els)), empty: digestBoard([]).text,
      phases: ["ok let's move on to the high level design", "now let's talk about the API gateway", "next is the API", "let's start with the functional requirements", "moving on to non-functional requirements", "I think we should use Kafka here", "let's wrap up", "let's dive into the bottlenecks"].map(phase),
      addressed: ["how many users should we support?", "so the client calls the gateway", "can you give me a hint", "should I shard by user id"].map(looksAddressed),
      ap, ah, op, o4,
    };
  });
  assert(r.text.includes("Components (3)") && r.text.includes("API Gateway; Redis [ellipse]; Postgres"), "components:\n" + r.text);
  assert(r.text.includes('API Gateway → Redis "INCR"'), "bound arrow with label:\n" + r.text);
  assert(r.text.includes("API Gateway → Postgres"), "unbound arrow resolved to nearest shapes:\n" + r.text);
  assert(r.text.includes('"FR: users can shorten URLs"') && !/"Postgres"/.test(r.text), "free text vs label:\n" + r.text);
  assert(r.diff.includes('+ component "Kafka"') && r.same === "no changes" && r.empty === "The board is empty.", "diff: " + r.diff);
  assert(JSON.stringify(r.phases) === JSON.stringify(["hld", null, "api", "fr", "nfr", null, "wrap", "deep"]), "phase intents " + JSON.stringify(r.phases));
  assert(JSON.stringify(r.addressed) === JSON.stringify([true, false, true, true]), "addressed " + JSON.stringify(r.addressed));
  const ap = r.ap;
  assert(ap.model === "claude-opus-5-5" && ap.max_tokens === 16000 && ap.system[0].cache_control.type === "ephemeral", "anthropic basics");
  assert(ap.output_config.effort === "low" && ap.output_config.format.type === "json_schema", "anthropic output_config");
  assert(ap.betas.includes("server-side-fallback-2026-07-01") && ap.fallbacks === "default", "anthropic fallbacks");
  assert(ap.messages[0].content[0].type === "image" && ap.messages[0].content[1].text === "U", "anthropic image first, then text");
  assert(!r.ah.fallbacks && !r.ah.betas && r.ah.output_config.effort === "low", "no server-side fallback on Haiku");
  assert(r.op.response_format.type === "json_object" && r.op.reasoning_effort === "low" && r.op.messages[0].role === "system", "openai params");
  assert(!("reasoning_effort" in r.o4) && r.o4.max_completion_tokens === 12000, "no reasoning_effort for non-reasoning models");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("demo interview: opening, question, hint, board review, phases, debrief, history", async () => {
  const { page, context, problems } = await openApp(browser, plain.url);
  assert(await page.getByText("Demo interviewer · scripted").isVisible(), "demo provider shown");
  await startProblem(page, "Distributed rate limiter");
  await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex/);
  await page.locator("#composer").fill("How many users should we support?");
  await page.locator("#composer").press("Enter");
  await waitForEntry(page, /^interviewer\|answer\|Good question\. Assume About 1M requests/i);
  await page.getByRole("button", { name: /^Hint/ }).click();
  await waitForEntry(page, /^interviewer\|hint\|/);
  await page.evaluate(() => window.SDI.engine.insertTemplate());
  const frames = await page.evaluate(() => window.SDI.engine.boardApi.getSceneElements().filter(e => e.type === "frame").map(e => e.name + ":" + (e.customData && e.customData.sdiPhase)));
  assert(frames.length === 7 && frames.includes("6 · High-level design:hld"), "template frames " + frames);
  await addBoard(page);
  await page.getByRole("button", { name: "Check my design" }).click();
  await waitForEntry(page, /^interviewer\|challenge\|/);
  await page.getByRole("button", { name: /^Next: Non-functional/ }).click();
  await page.waitForFunction(() => window.SDI.engine.session.phaseIdx === 1);
  await page.evaluate(() => window.SDI.engine.onFinal("Okay, let's move on to the high level design"));
  await page.waitForFunction(() => window.SDI.engine.session.phaseIdx === 5, null, { timeout: 8000 });
  assert(/HLD/.test(await page.locator(".ruler button.cur").innerText()), "ruler shows HLD");
  await page.screenshot({ path: path.join(OUT, "room-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(600);
  await page.screenshot({ path: path.join(OUT, "room-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await endInterview(page);
  await page.waitForSelector(".big-verdict", { timeout: 15000 });
  assert(await page.getByRole("heading", { name: "Scores" }).isVisible(), "scores shown");
  assert(await page.locator(".snap svg").count() === 1, "final board rendered");
  await page.screenshot({ path: path.join(OUT, "report.png"), fullPage: true });
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: /Debrief \+ transcript/ }).click();
  const file = await dl;
  assert(/^distributed-rate-limiter-\d{4}-\d\d-\d\d\.md$/.test(file.suggestedFilename()), "markdown filename " + file.suggestedFilename());
  await page.getByRole("button", { name: "New interview" }).click();
  await page.waitForSelector(".hist li");
  await page.reload();
  await page.waitForSelector(".hist li", { timeout: 15000 });
  await page.getByRole("button", { name: "Open debrief" }).first().click();
  await page.waitForSelector(".big-verdict");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("scheduler: stall nudge, overtime redirect, proactive cap, pause and resume", async () => {
  const { page, context, problems } = await openApp(browser, plain.url);
  await startProblem(page, "URL shortener");
  await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex/);
  // Pretend the candidate has been silent and idle for 3 minutes.
  await page.evaluate(() => { const e = window.SDI.engine, t = Date.now() - 180000; Object.assign(e.rt, { lastSpeechAt: t, lastTypeAt: t, lastBoardAt: t, lastInterjectAt: t }); e.tick(); });
  await waitForEntry(page, /^interviewer\|ask\|Take your time/);
  // Pretend the functional requirements phase has run 10 minutes over.
  await page.evaluate(() => {
    const e = window.SDI.engine, s = e.session, t = Date.now() - 120000;
    s.phaseLog[s.phaseLog.length - 1].start = e.elapsed() - 15 * 60000;
    Object.assign(e.rt, { lastSpeechAt: t, lastTypeAt: t, lastInterjectAt: t, stallNudges: 2 });
    e.tick();
  });
  await waitForEntry(page, /^interviewer\|redirect\|In the interest of time/);
  // With the hourly budget of unsolicited check-ins used up, routine check-ins don't call the AI.
  const before = await page.evaluate(() => {
    const e = window.SDI.engine, t = Date.now();
    e.rt.calls = Array.from({ length: 45 }, () => t);
    Object.assign(e.rt, { wordsTotal: e.rt.wordsAtEval + 100, lastEvalAt: t - 600000, lastInterjectAt: t - 600000, lastSpeechAt: t - 5000, lastTypeAt: t - 5000, lastBoardAt: t - 5000, stallNudges: 2 });
    e.rt.overtimeDone.add("fr");
    const calls = e.session.stats.aiCalls;
    e.tick();
    return { calls, thinking: e.rt.thinking };
  });
  assert(!before.thinking, "proactive cap respected");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.waitForSelector(".paused-veil");
  const t1 = await page.evaluate(() => window.SDI.engine.elapsed());
  await sleep(1500);
  assert(await page.evaluate(() => window.SDI.engine.elapsed()) === t1, "clock stops while paused");
  await page.locator(".paused-veil").getByRole("button", { name: "Resume interview" }).click();
  await page.waitForFunction(() => window.SDI.engine.session.status === "active");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("Anthropic SDK in the browser: request shape and reply", async () => {
  const captured = [];
  const { page, context, problems } = await openApp(browser, plain.url, { settings: { provider: "anthropic", anthropicKey: "sk-ant-test" } });
  await page.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON();
    captured.push({ headers: req.headers(), body });
    const text = body.messages[0].content.at(-1).text;
    const decision = /interview is starting now/.test(text)
      ? { action: "ask", say: "Hi, I'm Alex. Let's design a rate limiter.", hint_level: 0, phase: "fr", notes: "Opened." }
      : { action: "answer", say: "Assume about one million requests per second at peak.", hint_level: 0, phase: "fr", notes: "Scale given." };
    await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(decision) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } }) });
  });
  assert(await page.getByText("Anthropic API · claude-opus-5-5").isVisible(), "provider label");
  await startProblem(page, "Distributed rate limiter");
  await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex\. Let's design a rate limiter\./, 30000);
  await page.locator("#composer").fill("What scale should I plan for?");
  await page.locator("#composer").press("Enter");
  await waitForEntry(page, /^interviewer\|answer\|Assume about one million/, 30000);
  const { headers: h, body: b } = captured[0];
  // SDK 1.x sends the key as a bearer token (older releases used x-api-key).
  assert((h.authorization === "Bearer sk-ant-test" || h["x-api-key"] === "sk-ant-test") && h["anthropic-dangerous-direct-browser-access"] === "true", "auth + browser headers " + JSON.stringify(h));
  assert((h["anthropic-beta"] || "").includes("server-side-fallback-2026-07-01"), "fallback beta header: " + h["anthropic-beta"]);
  assert(b.model === "claude-opus-5-5" && b.fallbacks === "default" && !b.betas, "body model/fallbacks");
  assert(b.output_config.effort === "low" && b.output_config.format.schema.required.includes("notes"), "structured output");
  assert(b.system[0].cache_control.type === "ephemeral" && /You are Alex/.test(b.system[0].text), "cached system prompt");
  assert(/INTERVIEWER RUBRIC/.test(b.system[0].text) && /token bucket/i.test(b.system[0].text), "rubric in the cached system prompt");
  assert(!/that you are an AI unless|private notebook/i.test(b.system[0].text), "no phrasing that invites refusals");
  assert(/^CLOCK:/.test(b.messages[0].content.at(-1).text) && /TRIGGER:/.test(b.messages[0].content.at(-1).text), "turn prompt holds the live state");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("OpenAI SDK in the browser: request shape, retry without reasoning_effort", async () => {
  const captured = [];
  const { page, context, problems } = await openApp(browser, plain.url, { settings: { provider: "openai", openaiKey: "sk-test" } });
  await page.route("https://api.openai.com/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON();
    captured.push({ headers: req.headers(), body });
    if (captured.length === 1) return route.fulfill({ status: 400, contentType: "application/json", headers: cors, body: JSON.stringify({ error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model.", type: "invalid_request_error", param: "reasoning_effort", code: "unsupported_parameter" } }) });
    const decision = { action: "ask", say: "Hi, I'm Alex. Today we're designing a URL shortener.", hint_level: 0, phase: "fr", notes: "Opened." };
    await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ id: "c1", object: "chat.completion", created: 1, model: body.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(decision) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) });
  });
  await startProblem(page, "URL shortener");
  await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex\. Today we're designing a URL shortener\./, 30000);
  assert(captured.length === 2, "one retry, got " + captured.length);
  assert(captured[0].headers.authorization === "Bearer sk-test", "bearer key");
  assert(captured[0].body.reasoning_effort === "low" && !("reasoning_effort" in captured[1].body), "retried without reasoning_effort");
  assert(captured[1].body.response_format.type === "json_object" && captured[1].body.messages[0].role === "system", "json mode + system message");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("server.js proxy: Anthropic and OpenAI through official SDKs, keys never in the page", async () => {
  const mock = await startMockUpstream();
  const keyed = await startServer({ ANTHROPIC_API_KEY: "sk-ant-server", ANTHROPIC_BASE_URL: `http://127.0.0.1:${mock.port}`, OPENAI_API_KEY: "sk-server", OPENAI_BASE_URL: `http://127.0.0.1:${mock.port}/v1` });
  try {
    const { page, context, problems } = await openApp(browser, keyed.url);
    assert(await page.getByText("Local server · Anthropic · claude-opus-5-5").isVisible(), "auto picks the server");
    await startProblem(page, "Distributed rate limiter");
    await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex\. Let's design a rate limiter today\./, 20000);
    const a = mock.calls.find(c => c.url.startsWith("/v1/messages"));
    const auth = a.headers.authorization === "Bearer sk-ant-server" || a.headers["x-api-key"] === "sk-ant-server";
    assert(auth && (a.headers["anthropic-beta"] || "").includes("server-side-fallback-2026-07-01"), "anthropic auth + beta " + JSON.stringify(a.headers));
    assert(a.body.output_config.format.type === "json_schema" && a.body.system[0].cache_control, "anthropic body passed through");
    await page.evaluate(() => window.SDI.engine.saveSettings({ serverProvider: "openai" }));
    await page.locator("#composer").fill("How many requests per second?");
    await page.locator("#composer").press("Enter");
    await waitForEntry(page, /^interviewer\|answer\|Assume a million requests/, 20000);
    const o = mock.calls.find(c => c.url.startsWith("/v1/chat/completions"));
    assert(o.headers.authorization === "Bearer sk-server" && o.body.response_format.type === "json_object", "openai auth + json mode");
    const leaked = await page.evaluate(() => localStorage.getItem("sdi.settings") || "");
    assert(!/sk-ant-server|sk-server/.test(leaked), "keys stay on the server");
    const blocked = await page.evaluate(async () => (await fetch("api/ai", { method: "POST", body: "{}" })).status);
    assert(blocked === 403, "requests without the page's header are refused");
    const models = await page.evaluate(async () => (await (await fetch("api/models?provider=openai", { headers: { "X-SDI": "1" } })).json()).models);
    assert(models.includes("gpt-5.4-mini"), "model list");
    assert(!problems.length, problems.join("\n"));
    await context.close();
  } finally { keyed.child.kill(); mock.server.close(); }
});

await test("claude.ai runtime: sample, dictation gestures, Claude voice handoff, private db, downloads", async () => {
  const { page, context, problems } = await openApp(browser, plain.url, { settings: { voice: "claude", mic: true }, init: fakeClaudeRuntime });
  assert(await page.getByText("Claude · your claude.ai account").isVisible(), "claude provider");
  assert(await page.evaluate(() => window.SDI.Store.kind) === "claude", "db storage");
  await startProblem(page, "Distributed rate limiter");
  await waitForEntry(page, /^interviewer\|ask\|Hi, I'm Alex\. Today let's design a rate limiter/);
  await page.waitForFunction(() => window.__fake.speakCalls.length >= 1);
  const first = await page.evaluate(() => window.__fake.sampleCalls[0].opts);
  assert(first.modelTier === "quick" && first.cache === false, "live calls: quick tier, no cache " + JSON.stringify(first));
  // The Claude voice needs the mic closed, so the mic waits for a gesture; a tap on the board opens it.
  await page.waitForSelector(".micbar");
  await page.mouse.click(700, 500);
  await page.waitForFunction(() => window.SDI.engine.rt.mic === "listening", null, { timeout: 5000 });
  await page.evaluate(() => window.__fake.say("How many requests per second should we handle?"));
  await waitForEntry(page, /^candidate\|speech\|How many requests per second/);
  await waitForEntry(page, /^interviewer\|answer\|Assume about a million/);
  await page.waitForFunction(() => window.__fake.speakCalls.length >= 2, null, { timeout: 10000 });
  const ev = await page.evaluate(() => window.__fake.events.join(","));
  assert(!/tts\.busy|no_gesture/.test(ev), "no busy voice or gesture-less start: " + ev);
  assert(/dict\.start.*dict\.stop.*tts\.speak/.test(ev), "mic closes before Alex speaks: " + ev);
  // Any key reopens it.
  await page.waitForSelector(".micbar");
  await page.keyboard.press("Shift");
  await page.waitForFunction(() => window.SDI.engine.rt.mic === "listening", null, { timeout: 5000 });
  await addBoard(page);
  await page.getByRole("button", { name: "Check my design" }).click();
  await page.waitForFunction(() => window.__fake.sampleCalls.some(c => c.opts.images === 1), null, { timeout: 10000 });
  // Storage: private subtree, chunked when large. Autosave runs at most ~10 s behind, even while the candidate keeps talking.
  await page.waitForFunction(() => [...window.__fake.dbKeys()].some(k => k.includes("/b:")), null, { timeout: 15000 }).catch(() => {});
  const keys = await page.evaluate(() => [...window.__fake.dbKeys()]);
  assert(keys.some(k => k === "data/users/u_test/index") && keys.some(k => /^data\/users\/u_test\/s:/.test(k)) && keys.some(k => /^data\/users\/u_test\/b:/.test(k)), "db docs " + keys);
  const chunked = await page.evaluate(async () => {
    const big = { text: "x".repeat(300000) };
    await window.SDI.Store.put("bigtest", big);
    const parts = [...window.__fake.dbKeys()].filter(k => k.includes("bigtest")).length;
    const back = await window.SDI.Store.get("bigtest");
    await window.SDI.Store.put("bigtest", { text: "small" });
    const after = [...window.__fake.dbKeys()].filter(k => k.includes("bigtest")).length;
    return { parts, ok: back && back.text.length === 300000, after };
  });
  assert(chunked.parts === 3 && chunked.ok && chunked.after === 1, "chunking " + JSON.stringify(chunked));
  await endInterview(page);
  await page.waitForSelector(".big-verdict", { timeout: 15000 });
  assert((await page.locator(".big-verdict").innerText()).toLowerCase() === "hire", "AI verdict shown");
  const deep = await page.evaluate(() => window.__fake.sampleCalls.at(-1).opts);
  assert(deep.modelTier === "default", "debrief uses the default tier");
  await page.getByRole("button", { name: /Debrief \+ transcript/ }).click();
  await page.waitForFunction(() => window.__fake.saves.length === 1);
  assert(/\.md$/.test(await page.evaluate(() => window.__fake.saves[0].filename)), "download through the capability");
  // Sessions survive a reload (the fake db lives in sessionStorage).
  await page.reload();
  await page.waitForSelector(".hist li", { timeout: 15000 });
  await page.getByRole("button", { name: "Open debrief" }).first().click();
  await page.waitForSelector(".big-verdict");
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("claude.ai failures: refusals, prose replies and outages still get an answer, visibly logged", async () => {
  const { page, context, problems } = await openApp(browser, plain.url, { settings: { voice: "off", mic: false }, init: fakeClaudeRuntime });
  await page.evaluate(() => { window.__fake.mode = "refuse"; });
  await startProblem(page, "Top-K videos");
  // Refused full request -> the simpler plain-text request answers.
  await waitForEntry(page, /^interviewer\|ask\|What does a user need to be able to do first\?/);
  const lite = await page.evaluate(() => window.__fake.sampleCalls.find(c => c.lite));
  assert(lite && lite.opts.modelTier === "default" && !/Reply with one JSON object/.test(lite.input), "simple plain-text request on the default tier " + JSON.stringify(lite));
  // Prose instead of JSON -> the prose is used.
  await page.evaluate(() => { window.__fake.mode = "prose"; });
  await page.getByRole("button", { name: /^Hint/ }).click();
  await waitForEntry(page, /^interviewer\|hint\|Sure! Think about how you would count views/);
  // Everything down -> a prepared hint from the question's rubric, plus a visible error with the platform's code.
  await page.evaluate(() => { window.__fake.mode = "allfail"; });
  await page.getByRole("button", { name: /^Hint/ }).click();
  await waitForEntry(page, /^system\|error\|.*\[upstream_error\].*prepared notes/);
  await waitForEntry(page, /^interviewer\|hint\|.*Users should be able to|^interviewer\|hint\|Start with this one/);
  const prepared = await page.evaluate(() => window.SDI.engine.session.transcript.filter(e => e.prepared).length);
  assert(prepared >= 1, "prepared reply marked");
  assert(await page.locator(".msg.alex .hd", { hasText: "prepared" }).count() >= 1, "feed labels prepared replies");
  await page.locator("#composer").fill("can you give me some hints? how should I write the functional requirements");
  await page.locator("#composer").press("Enter");
  await waitForEntry(page, /^candidate\|chat\|can you give me some hints/);
  await page.waitForFunction(() => window.SDI.engine.session.transcript.filter(e => e.prepared).length >= 2, null, { timeout: 10000 });
  const log = await page.evaluate(() => window.SDI.engine.session.errorLog.map(e => `${e.kind}:${e.raw}`));
  assert(log.includes("opening:refused") && log.includes("hint:upstream_error") && log.includes("hint (simple):upstream_error"), "error log " + log.join(", "));
  // The debrief falls back to rules, then succeeds when Claude is back.
  await endInterview(page);
  await page.waitForSelector(".big-verdict", { timeout: 15000 });
  assert(await page.getByText("This is a rule-based debrief.").isVisible(), "fallback debrief labelled");
  await page.evaluate(() => { window.__fake.mode = "ok"; });
  await page.getByRole("button", { name: "Ask Alex for the full debrief again" }).click();
  await page.waitForFunction(() => { const f = window.SDI.engine.session.feedback; return f && !f.fallback && f.verdict === "Hire"; }, null, { timeout: 10000 });
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

await test("phone width: no horizontal scroll on home and in the room", async () => {
  const { page, context, problems } = await openApp(browser, plain.url, { viewport: { width: 390, height: 844 } });
  const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.screenshot({ path: path.join(OUT, "home-mobile.png") });
  await startProblem(page, "Game leaderboard");
  await waitForEntry(page, /^interviewer\|ask\|/);
  const roomOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.screenshot({ path: path.join(OUT, "room-mobile.png") });
  assert(homeOverflow <= 0 && roomOverflow <= 0, `overflow home=${homeOverflow} room=${roomOverflow}`);
  assert(!problems.length, problems.join("\n"));
  await context.close();
});

plain.child.kill();
await browser.close();
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
