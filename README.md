<div align="center">

<img src="docs/logo.svg" width="96" alt="Omni Design logo">

# Omni Design

**The open-source AI system design interviewer.**<br>
Talk through your design and draw it on a whiteboard. Omni Design listens, reads your diagram, and asks the
follow-ups real interviewers ask. Bring your own Claude, ChatGPT (OpenAI) or any compatible API key.

[![License: MIT](https://img.shields.io/badge/license-MIT-2b55e6.svg)](LICENSE)
[![No build step](https://img.shields.io/badge/build-none-0a7f72.svg)](#how-it-works)
[![Works with Claude](https://img.shields.io/badge/works%20with-Claude-9a5c08.svg)](#connect-an-ai)
[![Works with ChatGPT](https://img.shields.io/badge/works%20with-OpenAI-1b7543.svg)](#connect-an-ai)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-b12f4c.svg)](CONTRIBUTING.md)

<a href="docs/demo.mp4"><img src="docs/demo.gif" width="760" alt="30-second demo: pick a question, talk and draw, get follow-ups and a hint, then a scored debrief"></a>

<sub>30-second walkthrough (<a href="docs/demo.mp4">watch the MP4</a>). Recorded in the built-in demo mode, so Alex's lines are scripted and the debrief is a sample. With an API key, Alex is a real AI.</sub>

</div>

---

## What it is

Most system design prep is reading. Omni Design makes you **do** the round: a timed, voice-driven mock interview on a
real whiteboard, with an interviewer who pushes back.

- You talk (or type) and draw boxes and arrows on an [Excalidraw](https://excalidraw.com) whiteboard.
- **Alex**, the AI interviewer, listens the whole time and **reads your board**: components, arrows, labels, notes.
- Alex stays quiet while you work and steps in at natural pauses with scenario questions: *"One client sends 100x its
  normal traffic and your servers fall over. How do you protect them?"* then *"Where does the limiter live?"* then
  *"Two gateways read the same counter at once. What happens?"*
- Stuck? Press **Hint**. Hints escalate from a nudge, to naming the problem, to naming the technique and its trade-off.
- Press **End interview** for a debrief: scores in six areas, what you missed and how a strong answer handles it,
  and a reference design.

It is built for the moment you draw a basic design and don't yet know that the database needs sharding, that
aggregation belongs in a stream processor, or that you need a rate limiter. Alex asks until you find it.

## Features

| | |
|---|---|
| **Timed 45 to 90 minute rounds** | A phase ruler tracks functional requirements, non-functional requirements, entities, data flow, API, high-level design, deep dives and wrap-up, each with a time budget. |
| **20 classic questions** | Rate limiter, URL shortener, YouTube top-K, Uber, news feed, WhatsApp, YouTube, Dropbox, Ticketmaster, web crawler, notifications, distributed cache, ad click aggregator, Google Docs, Yelp, payments, typeahead, leaderboard, job scheduler, live comments. Or bring your own prompt. |
| **Reads your whiteboard** | A text digest of the diagram goes to the AI on every call, plus an image of the board for reviews and deep dives. |
| **Natural cadence** | Answers direct questions at once; otherwise waits for a pause and something new. Three styles: Realistic, Balanced, Coach. |
| **Voice both ways** | Continuous speech recognition in, spoken replies out, or text only. Headphone mode lets you interrupt Alex. |
| **Built for long sessions** | Auto-restarting mic, an interviewer notebook as long-term memory, autosave, pause and resume, resume after closing the tab. |
| **Scored debrief** | Six scored areas, missed topics with how to handle them, a reference design, next topics. Export as Markdown, PNG or JSON. |
| **Private by design** | No account, no backend you don't run. Keys stay in your browser or in server environment variables. |
| **Single file, no build** | `index.html` plus React, htm and Excalidraw from CDNs. Easy to read, fork and hack. |

## Quick start

### 1. Open the page (fastest)

Download `index.html` and open it in Chrome, Edge or Safari, or host the folder on any static host such as GitHub Pages.
Open **Settings**, pick **OpenAI API key** or **Anthropic API key**, paste a key, and press **Test connection**.
Without a key, a scripted demo interviewer lets you try the whole flow.

### 2. Run the local server (keeps keys out of the browser)

Requires Node 22 or newer.

```bash
git clone https://github.com/11fenil11/OmniDesign.git
cd OmniDesign
npm install --omit=dev
```

```bash
ANTHROPIC_API_KEY=sk-ant-... npm start
```

Then open http://localhost:8787. For ChatGPT models use `OPENAI_API_KEY=sk-... npm start`. Set both and choose in
Settings. `OPENAI_BASE_URL` points it at any OpenAI-compatible server (Ollama, OpenRouter, LM Studio, vLLM).

### 3. Run inside Claude (no key at all)

Paste `index.html` into a Claude artifact (drop its first three lines: the doctype and two meta tags). Inside
claude.ai it uses the viewer's own Claude account, Claude dictation and voice, and private saved sessions.

## Connect an AI

| Provider | How | Notes |
|---|---|---|
| **Anthropic (Claude)** | Key in Settings, or `ANTHROPIC_API_KEY` on the server | Default model `claude-opus-5-5`: low effort during the interview, high for the debrief, structured JSON output, prompt-cached instructions. Any model ID works. |
| **OpenAI (ChatGPT models)** | Key in Settings, or `OPENAI_API_KEY` on the server | Use **Load models from my account** to pick one your key can use. JSON mode, reasoning effort on reasoning models. |
| **OpenAI-compatible** | Base URL in Settings, or `OPENAI_BASE_URL` | Ollama, OpenRouter, LM Studio, vLLM and similar. |
| **Claude artifact** | Nothing to configure | Only inside claude.ai. |
| **Demo** | Nothing to configure | Scripted, no AI. |

A ChatGPT or Claude chat *subscription* does not include an API key; create one in the provider's developer console.
A 60-minute interview makes roughly 25 to 45 short calls (about 4 to 5 thousand input tokens each) plus one larger
debrief call.

## How it works

1. **Listening.** Your speech becomes text continuously (browser speech recognition, or Claude dictation inside
   claude.ai). Typed messages go straight to Alex.
2. **Seeing.** Every call includes a compact digest of the board: labeled components grouped by section, arrows with
   labels, free-text notes, and what changed since Alex last looked.
3. **Deciding.** The app decides *when* to consult the AI; the AI decides *what* to say, and silence is its default.
   Direct requests (a question, Hint, Check my design) are answered immediately. Routine check-ins need a pause,
   something new, and enough time since Alex last spoke. Stalls, overtime and the clock add their own nudges.
4. **Remembering.** Each call carries the recent conversation plus Alex's own rewritten notebook, so hour-long
   sessions don't lose the thread.
5. **Never silent when you ask.** If the AI call fails, Alex retries with a simpler request, then answers from the
   question's prepared notes, and shows the error code.

| Control | Shortcut |
|---|---|
| Hint (escalates 1 to 3) | Alt+H |
| Check my design | Alt+R |
| Next phase | Alt+N |
| Mic on/off | Alt+M |
| Pause | Alt+P |

## Privacy

- No analytics, no telemetry, no accounts.
- Speech is transcribed by your browser's recognizer (Chrome sends audio to Google) or by Claude dictation.
- Transcripts, board digests and board images go only to the AI provider you choose.
- Sessions are stored in your browser (IndexedDB). Keys typed into Settings live in your browser's local storage;
  on shared machines use the local server and environment variables.
- Never commit exported sessions: they contain what you said.

## Tests

```bash
npm install
npx playwright install chromium
npm test
```

Nine end-to-end browser tests cover the board digest, a full interview through the debrief, the interjection
scheduler, the exact requests sent to the Anthropic and OpenAI SDKs (network mocked), the local server, a simulated
claude.ai runtime, failure recovery and phone layouts.

## Project layout

| Path | What it is |
|---|---|
| `index.html` | The whole app. Sections are marked `==== N. NAME ====`. |
| `server.js` | Optional local server that adds API keys and calls the official SDKs. |
| `LLM_BRIEF.md` | A map of the code for ChatGPT, Claude or any other assistant helping you modify it. |
| `tests/` | Playwright end-to-end tests. |
| `docs/` | Logo, banner and demo video. |

## Roadmap ideas

More questions, Gemini and Ollama native providers, a shareable debrief page, interview history charts, localized
speech recognition, and a "design review" mode for real projects. Ideas and pull requests are welcome.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and open an issue or pull request.

## Author

Built by **Fenil Parmar**. If you'd like to contribute or have ideas, open an issue or a discussion on this
repository.

## License

[MIT](LICENSE)

<sub>Keywords: system design interview, mock interview, AI interviewer, interview practice, interview preparation,
system design practice, Excalidraw, whiteboard, Claude, Anthropic, ChatGPT, OpenAI, LLM, voice interview, speech
recognition, bring your own API key, open source, rate limiter, URL shortener, distributed systems, software
engineering interview, FAANG, staff and senior engineer interview.</sub>
