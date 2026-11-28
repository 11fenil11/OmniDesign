# Contributing to Omni Design

Contributions are welcome: new questions, better interviewer behavior, bug fixes, translations, docs.

## Quick start

```bash
git clone https://github.com/11fenil11/OmniDesign.git
cd OmniDesign
npm install
npx playwright install chromium
npm test
```

The whole app is `index.html` (no build step). Read [`LLM_BRIEF.md`](LLM_BRIEF.md) first: it maps every section of the
file and the contracts between them, and is written to help both people and AI assistants.

## Good first contributions

- **Add a question.** Append an entry to `PROBLEMS` (section 9 of `index.html`). Write deep-dive probes as concrete
  scenarios with numbers ("one key gets 50k requests a second, what happens to that node?"), not as topic names.
- **Tune the interviewer.** `STYLES` (cadence) and `INTERVIEWER_INSTRUCTIONS` (behavior). Describe what you saw
  in a real session and what you expected.
- **Add a provider** (Gemini, Ollama native, Bedrock): see `resolveProvider` and `aiComplete`.
- **Whiteboard digest.** `digestBoard` turns Excalidraw elements into the text the interviewer reads. Edge cases
  (grouped shapes, icons, hand-drawn boxes) are worth improving.

## Pull requests

1. Open an issue first for anything large.
2. Keep changes focused. Run `npm test`; add a test when behavior changes.
3. Don't add a build step or a framework; the single-file, no-build design is deliberate.
4. Never commit keys, session exports or personal data. Exported sessions contain your spoken answers.

## Contact

Questions or ideas: open a GitHub issue or discussion on this repository.
