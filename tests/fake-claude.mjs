// A stand-in for the claude.ai artifact runtime (window.claude.use), faithful to the parts of the contract the page
// depends on: sample.json (memoryless calls), dictation (start only from the viewer's own click or key press),
// tts (refuses with "busy" while dictation holds the mic), db (documents under data/users/<id>/, 256 KiB limit),
// user (viewer id) and downloads. Injected with page.addInitScript, so it must be self-contained.
export function fakeClaudeRuntime() {
  const F = (window.__fake = { sampleCalls: [], speakCalls: [], saves: [], events: [] });
  const GESTURE = /^(pointerdown|pointerup|mousedown|mouseup|click|keydown|keyup|touchend)$/;
  const AREAS = ["Requirements & scoping", "Core entities & API", "High-level design", "Deep dives & scalability", "Trade-offs & reasoning", "Communication & time management"];
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  // db, kept in sessionStorage so it survives a reload like the real store does
  let store;
  try { store = new Map(JSON.parse(sessionStorage.getItem("__fakeDb") || "[]")); } catch (e) { store = new Map(); }
  const persist = () => sessionStorage.setItem("__fakeDb", JSON.stringify([...store]));
  F.dbKeys = () => store.keys();
  const docRef = (path) => {
    const segs = path.split("/");
    if (segs.length % 2) throw new TypeError("document paths need an even number of segments: " + path);
    return {
      id: segs.at(-1), path,
      async get() { await wait(2); const v = store.get(path); return { id: segs.at(-1), exists: v !== undefined, data: () => (v === undefined ? undefined : JSON.parse(JSON.stringify(v))), metadata: { fromCache: false, hasPendingWrites: false } }; },
      async set(data) {
        await wait(2);
        if (!path.startsWith("data/users/u_test/")) throw { code: "invalid_argument", message: "outside the viewer's subtree" };
        if (JSON.stringify(data).length > 262144) throw { code: "invalid_argument", message: "document over 256 KiB" };
        store.set(path, JSON.parse(JSON.stringify(data))); persist();
      },
      async update(data) { const v = store.get(path); if (v === undefined) throw { code: "invalid_argument", message: "missing" }; store.set(path, { ...v, ...data }); persist(); },
      async delete() { store.delete(path); persist(); },
      onSnapshot() { return () => {}; },
      collection(p) { return colRef(path + "/" + p); },
    };
  };
  const colRef = (path) => ({ path, doc: (id) => docRef(path + "/" + (id || Math.random().toString(36).slice(2))) });
  const db = Object.freeze({ doc: docRef, collection: colRef });

  // dictation
  const d = { state: "idle", partial: [], final: [], states: [] };
  const setState = (state, reason) => { d.state = state; d.states.forEach(h => h(reason ? { state, reason } : { state })); };
  const dictation = Object.freeze({
    start() {
      const ev = window.event;
      if (!ev || !GESTURE.test(ev.type)) { F.events.push("no_gesture"); return Promise.reject({ code: "no_gesture", message: "start() must come from a click or key press" }); }
      F.events.push("dict.start");
      if (d.state === "listening") return Promise.resolve();
      setState("starting");
      return wait(30).then(() => setState("listening"));
    },
    stop() {
      if (d.state === "idle") return Promise.resolve();
      F.events.push("dict.stop");
      setState("finishing");
      return wait(20).then(() => setState("idle", "stopped"));
    },
    active: () => d.state !== "idle",
    onPartial(h) { d.partial.push(h); return () => {}; },
    onFinal(h) { d.final.push(h); return () => {}; },
    onState(h) { d.states.push(h); return () => {}; },
  });
  F.say = (text) => { if (d.state !== "listening") return false; d.final.forEach(h => h({ text })); return true; };

  // tts
  const tts = Object.freeze({
    speak(text, opts) {
      if (d.state !== "idle") { F.events.push("tts.busy"); return Promise.reject({ code: "busy", message: "the platform is using the microphone" }); }
      F.events.push("tts.speak");
      F.speakCalls.push({ text, opts });
      return wait(60).then(() => ({ playedMs: 60 }));
    },
    add(text) { return this.speak(text); },
    stop: () => Promise.resolve(), pause: () => Promise.resolve(), resume: () => Promise.resolve(), setRate: () => Promise.resolve(),
    active: () => false, voices: () => Promise.resolve(["buttery", "airy", "glassy", "rounded"]), languages: () => Promise.resolve(["en"]),
    onState: () => () => {}, onLine: () => () => {}, onPosition: () => () => {},
  });

  // sample: answers by reading the TRIGGER line the page sends
  const decide = (input) => {
    if (/connectivity check/.test(input)) return { ok: true };
    if (/Write the debrief JSON now/.test(input)) {
      return { verdict: "Hire", level: "Senior", summary: "Clear requirements and a sensible design; deep dives on hot keys were thin.",
        scores: AREAS.map(area => ({ area, score: 3, comment: "Meets the bar." })), strengths: ["Scoped the problem quickly"],
        improvements: ["Estimate load before choosing the store"], missed: [{ topic: "Hot keys", why: "One API key can saturate a shard.", how: "Use local buckets with periodic sync." }],
        reference: "Gateway middleware with a Redis token bucket per key, rules cached locally.", next: ["Top-K heavy hitters"] };
    }
    const trig = (input.match(/TRIGGER: ([^\n]+)/) || [])[1] || "";
    const r = (action, say, hint_level = 0) => ({ action, say, hint_level, phase: "fr", notes: "Fake notes." });
    if (/interview is starting now/.test(trig)) return r("ask", "Hi, I'm Alex. Today let's design a rate limiter. Where would you like to start?");
    if (/addressed to you|typed this to you/.test(trig)) return r("answer", "Assume about a million requests per second at peak.");
    if (/Hint button/.test(trig)) return r("hint", "What happens if one client sends a hundred times its normal traffic?", 1);
    if (/look at their whiteboard/.test(trig)) return r("challenge", "Where exactly does the counter live, and what happens when two gateways update it at once?");
    return r("silent", "");
  };
  // F.mode simulates failures seen in the wild: "refuse" (sample.json refused), "prose" (Claude answered in prose, so
  // sample.json rejects invalid_json with the raw reply on e.text), "allfail" (every call fails upstream).
  F.mode = "ok";
  F.liteCalls = 0;
  const sample = async (input, opts = {}) => {
    F.liteCalls++;
    F.sampleCalls.push({ lite: true, input: String(input).slice(0, 2000), opts: { modelTier: opts.modelTier, cache: opts.cache, images: 0 } });
    await wait(30);
    if (F.mode === "allfail") throw { code: "upstream_error", message: "upstream failed" };
    return { text: "Alex: What does a user need to be able to do first? Start with that one.", truncated: false, modelTierApplied: opts.modelTier || "default" };
  };
  sample.json = async (input, opts = {}) => {
    F.sampleCalls.push({ input: String(input).slice(0, 4000), opts: { modelTier: opts.modelTier, cache: opts.cache, images: opts.images ? opts.images.length : 0 } });
    await wait(40);
    if (opts.signal && opts.signal.aborted) throw { code: "cancelled", message: "cancelled" };
    if (F.mode === "refuse") throw { code: "refused", message: "Claude declined this input." };
    if (F.mode === "prose") throw { code: "invalid_json", message: "No JSON value in the reply.", text: "Sure! Think about how you would count views without updating one row per view." };
    if (F.mode === "allfail") throw { code: "upstream_error", message: "upstream failed" };
    return decide(String(input));
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 4, maxInputBytes: 20e6, mediaTypes: ["image/png", "image/jpeg"] }, modelTiers: ["default", "complex", "quick"] });

  const user = Object.freeze({ id: async () => "u_test", me: async () => ({ id: "u_test", name: "", email: null, avatarUrl: "", color: "#888", isOwner: true, canEdit: true }), isOwner: async () => true, canEdit: async () => true, can: async () => null });
  const downloads = Object.freeze({ save: async ({ filename, data }) => { F.saves.push({ filename, size: typeof data === "string" ? data.length : (data && data.size) || 0 }); return { status: "saved" }; } });
  const caps = { sample: Object.freeze(sample), dictation, tts, db, user, downloads };
  window.claude = Object.freeze({ use: (name) => wait(15).then(() => caps[name] || null) });
}
