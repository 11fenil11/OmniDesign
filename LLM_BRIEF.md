# Brief for ChatGPT, Claude or any LLM working on Omni Design

Read this file first. It's ~1,500 words and maps the whole app, so you can open only the section of `index.html` you
need instead of all ~240 KB of it.

## What it is

Omni Design is a single-page web app for live mock system design interviews. The candidate talks and draws on an Excalidraw
whiteboard. An AI interviewer ("Alex") gets the speech transcript plus a text digest of the board, decides at natural
moments whether to say something (usually it stays silent), gives escalating hints on request, and writes a scored
debrief at the end. No build step: React 18 UMD + htm templates + Excalidraw 0.17.6 UMD from CDNs.

## How to run it with ChatGPT models

1. Open `index.html` in Chrome (double-click works) or host the folder on any static host (GitHub Pages works).
2. Settings → "OpenAI API key (ChatGPT models)" → paste a key from platform.openai.com → "Load models from my
   account" → pick a model → "Test connection".
3. Or keep the key out of the browser: `npm install --omit=dev`, then `OPENAI_API_KEY=sk-... npm start`, then open
   http://localhost:8787.

A ChatGPT subscription alone gives web pages no key. If a chat preview (such as ChatGPT Canvas) can't reach
api.openai.com from its sandbox, download the file and open it locally instead.

If you are asked to "host" or "show" it: serve `index.html` as is. Don't rewrite it into a framework project; it has
no build step on purpose.

## File map

| File | Purpose |
|---|---|
| `index.html` | Everything: CSS, constants, question bank, board digest, prompts, providers, voice, engine, UI. |
| `server.js` | Optional Node server: serves the page; `POST /api/ai` forwards the page's prepared SDK params to Anthropic or OpenAI with keys from env vars; `GET /api/health`, `GET /api/models`. Refuses requests without header `X-SDI: 1`, from other origins, or with a non-loopback Host. |
| `tests/run.mjs` | Playwright end-to-end tests (`npm test`). `tests/fake-claude.mjs` simulates the claude.ai runtime. |

`index.html` sections (search for the marker `==== N.`):

| # | Section | What's there |
|---|---|---|
| 0–7 | CSS | Tokens (light/dark), base, top bar and phase ruler, home, interview room, report, dialogs, responsive. |
| 8 | CONSTANTS | `PHASES` (8 phases with minute budgets for 60 min), `STYLES` (realistic/balanced/coach cadence in seconds), `LEVERS` (symptom → technique). |
| 9 | PROBLEM BANK | `PROBLEMS`: 20 questions with a private rubric each. |
| 10 | UTILITIES | Small helpers, `parseJSONLoose`. |
| 11 | WHITEBOARD | `digestBoard(elements)` → `{text, sig, stats}`; `diffDigest(prev, next)`; `templateElements()` (one frame per phase); PNG/SVG export. |
| 12 | PROMPTS | `INTERVIEWER_INSTRUCTIONS`, `buildSystemPrompt` (cached part), `buildTurnPrompt` (live part), `TRIGGER_TEXT`, feedback and rubric prompts, JSON schemas, normalizers, speech heuristics (`looksAddressed`, `detectPhaseIntent`). |
| 13 | PLATFORM | `detectPlatform()`: claude.ai capabilities via `window.claude.use()`, local server via `api/health`. |
| 14 | STORAGE | `Store` (claude.ai db, IndexedDB or memory; chunks values over 120k chars) and `Sessions`. |
| 15 | AI PROVIDERS | `resolveProvider(settings)`, `aiComplete(settings, req)`, `anthropicParams`, `openaiParams`, `Demo`. |
| 16 | VOICE | `DictationSTT`, `WebSpeechSTT` (auto-restarting), `ClaudeTTS`, `BrowserTTS`, wake lock, `saveFile`. |
| 17 | ENGINE | `class Engine`: session lifecycle, clock, mic, transcript, the `tick()` scheduler, `runAI`, debrief, autosave, exports. |
| 18 | UI | React components: `App`, `TopBar`, `PhaseRuler`, `Home`, `Room`, `Board` (Excalidraw), `Presence`, `PhaseGuide`, `Feed`, `Composer`, `Report`, `SettingsDialog`. |
| 19 | BOOT | Gesture listener that reopens the mic, Alt shortcuts, autosave on hide, render. |

## Core contracts

**AI request** (all providers): `aiComplete(settings, { system, user, images: [{blob, mediaType}], schema, deep, signal, meta })`
returns `{ data, text }`. `deep` selects the slower debrief model or effort. `meta` is the structured context the
demo interviewer uses.

**Interviewer decision** (JSON the model must return each turn):

```json
{"action": "silent|answer|ask|hint|challenge|redirect|acknowledge|wrap_up",
 "say": "spoken words, empty when silent",
 "hint_level": 0,
 "phase": "fr|nfr|entities|flow|api|hld|deep|wrap",
 "notes": "the interviewer's full rewritten notebook (its long-term memory)"}
```

**Turn prompt** = system (instructions + problem + private rubric + style, identical all session, so it's cacheable)
+ user (clock and phase budget, state, notes, things already said, board digest, board changes, the last ~7,000
characters of conversation, and the trigger). The debrief returns `verdict`, `level`, `summary`, six `scores` (1–4),
`strengths`, `improvements`, `missed[{topic, why, how}]`, `reference`, `next`.

**Triggers** (`Engine.tick()` and event handlers decide when to call): `opening`, `question` (speech addressed to
the interviewer), `chat`, `hint`, `review`, `periodic`, `deep_drive`, `stall`, `overtime`, `phase`, `time_warning`,
`time_up`. Direct kinds (opening, question, chat, hint, review) skip the cadence limits. Everything else waits for a
pause, needs new material, respects `STYLES[style]` gaps, and is capped at 45 calls per hour.

**Session** (saved as `s:<id>`, board as `b:<id>`, list as `index`):
`{id, status: active|paused|ended, problem, settings: {style, durationMin}, clock: {acc, since}, phaseIdx, phaseLog[{id, start, end}], transcript[{id, t, role: candidate|interviewer|system, kind, text, level}], notes, hints, stats, feedback}`.

**Question** (`PROBLEMS` entry):
`{id, title, category, level, tags[], prompt, scale, scope, fr[], nfr[], entities, api, hld, deep: [[topic, scenario question, strong answer]], pitfalls}`.

## Common changes

| Change | Where |
|---|---|
| Add a question | Append to `PROBLEMS` (section 9) in the shape above. Write deep-dive probes as concrete scenarios with numbers. |
| Make Alex talk more or less | `STYLES` (section 8): `checkIn`, `gap`, `deepGap`, `stall`, `over`. |
| Change phases or budgets | `PHASES` (section 8); keep the ids, since prompts and the template use them. |
| Change Alex's personality or rules | `INTERVIEWER_INSTRUCTIONS` (section 12). Keep the JSON reply format. |
| Add an AI provider | `resolveProvider` + a branch in `aiComplete` (section 15) + an option in `SettingsDialog`. |
| Default models | `DEFAULT_SETTINGS` in section 17 (`anthropicModel`, `openaiModel`). |

## Things that are easy to break

- **claude.ai rules.** Dictation `start()` must be called synchronously inside a click or key handler (see
  `reopenMicOnGesture` and `startInterview`). The Claude voice refuses to speak while dictation holds the mic, so
  `speak()` stops the mic first. Inside claude.ai the page can't fetch other sites, so `Platform.sandboxed`
  disables the API-key and server providers there.
- **Direct requests must never go unanswered.** `runAI` → `recover()` (one plain-text retry via `buildLitePrompt`)
  → `preparedReply()` (rubric-based `Demo` reply). Errors land in `session.errorLog` with the provider's raw code.
- **Excalidraw `onChange` fires constantly.** The engine compares `getSceneVersion` before doing anything.
- **`Board` is memoized** on session id and theme. Don't pass it props that change often.
- **Saves capture state up front** in `flushSave`, because the session can switch while a save is in flight.
- **Pinned CDN versions**: React 18.3.1, htm 3.1.1, Excalidraw 0.17.6 (the last version with a UMD build),
  `@anthropic-ai/sdk` 1.8.0 and `openai` 7.55.0 (loaded on demand from jsDelivr only for browser-key providers).
- Run `npm test` after changes. It needs Playwright's Chromium and internet access for the CDNs.
