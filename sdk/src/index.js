// Taigi TTS web SDK (Guā-hâng 外行 voice, runs in the browser).
//
//   import { TaigiTTS } from "https://<server>/taigi-tts/taigi-tts.js";
//   const tts = await TaigiTTS.load({ onProgress: (p) => console.log(p.loaded, p.total) });
//   await tts.speak("歹勢，我毋知影。");                       // play, sentence by sentence
//   const { audio, sampleRate } = await tts.synthesize("…");   // Float32Array, 24 kHz
//   const wavBytes = TaigiTTS.toWav(audio);
//
// Weights, voice and output audio: CC BY-SA 4.0 (Ryan Jelinek, Guā-hâng TTS; speaker Ông Siù-iông 王秀容,
// Suí-siann 台灣媠聲). Do not use the voice to impersonate her or anyone else.
import { toWav, SAMPLE_RATE } from "./synth.js";

const BASE = new URL("./", import.meta.url).href;
/* global __BUILD__ */
const WORKER_URL = BASE + "taigi-tts-worker.js?v=" + (typeof __BUILD__ === "string" ? __BUILD__ : "dev");

export const ATTRIBUTION = "Guā-hâng TTS 外行 by Ryan Jelinek (CC BY-SA 4.0), " +
  "https://huggingface.co/Ryanjelly/gua-hang-taigi-tts. Speaker: Ông Siù-iông 王秀容 (Suí-siann 台灣媠聲).";

function makeWorker() {
  // A module worker from a blob that imports the real script: works when the page and the SDK are on different
  // origins (a cross-origin URL cannot be passed to new Worker directly).
  const src = `import ${JSON.stringify(WORKER_URL)};`;
  const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
  const w = new Worker(url, { type: "module", name: "taigi-tts" });
  URL.revokeObjectURL(url);
  return w;
}

export class TaigiTTS {
  /**
   * @param {object} [opts]
   * @param {"fp16"|"fp32"} [opts.precision="fp16"] model files: fp16 storage (64 MB, default) or fp32 (128 MB); both compute in fp32
   * @param {"wasm"|"webgpu"} [opts.backend="wasm"]
   * @param {number} [opts.threads=4] WASM threads (needs a cross-origin-isolated page; else 1)
   * @param {(p: {loaded: number, total: number, building: number|null}) => void} [opts.onProgress] bytes downloaded;
   *   building: 0..1 while this browser builds the lexicon from the MOE spreadsheet (the first load only), else null
   */
  static async load(opts = {}) {
    const t = new TaigiTTS();
    await t._init(opts);
    return t;
  }

  constructor() {
    this._w = null;
    this._seq = 0;
    this._pending = new Map();
    this.info = null;
  }

  _init(opts) {
    this._w = makeWorker();
    return new Promise((resolve, reject) => {
      this._w.onerror = (e) => reject(new Error("worker failed to start: " + (e.message || e.type)));
      this._w.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === "progress") opts.onProgress?.({ loaded: m.loaded, total: m.total, building: m.building });
        else if (m.type === "debug") console.debug("taigi-tts", m);
        else if (m.type === "ready") { this.info = m.info; this._w.onmessage = (e) => this._dispatch(e.data); resolve(); }
        else if (m.type === "error") reject(new Error(m.message));
      };
      const { onProgress, ...rest } = opts;
      this._w.postMessage({ type: "init", opts: rest });
    });
  }

  _dispatch(m) {
    const p = this._pending.get(m.id);
    if (!p) return;
    if (m.type === "error") { this._pending.delete(m.id); p.reject(new Error(m.message)); return; }
    p.handle(m);
  }

  _call(msg, handle) {
    const id = ++this._seq;
    return {
      id,
      promise: new Promise((resolve, reject) => {
        this._pending.set(id, { reject, handle: (m) => handle(m, (v) => { this._pending.delete(id); resolve(v); }) });
        this._w.postMessage({ ...msg, id });
      }),
    };
  }

  /** The front end's reading: [{sentence, line}] (numeric Tâi-lô as the model is fed it). */
  tailo(text, { accent = "moe" } = {}) {
    return this._call({ type: "tailo", text, accent }, (m, done) => done(m.sentences)).promise;
  }

  /**
   * Input check, without synthesizing: {ok, text, sentences, issues, counts}. ok is false when something would not be
   * spoken (unknown character, English word, unread digits). Warnings: Mandarin words (with a Taigi suggestion),
   * ignored symbols. Info: ambiguous readings. Each issue has type, level, text, index, length (UTF-16 offsets into
   * text.normalize("NFC")), message (繁體中文) and, for Mandarin words, suggestion.
   */
  check(text, { accent = "moe" } = {}) {
    return this._call({ type: "check", text, accent }, (m, done) => done(m.result)).promise;
  }

  /**
   * Synthesize sentence by sentence. onChunk({index, sentence, line, pauseBefore, audio}) gets each sentence as it is
   * ready. Resolves to {audio (all sentences joined, 0.3 s apart), sampleRate, sentences, timing}.
   * opts: seed (1), accent ("moe" | "suisiann"), steps (10), temperature (0.667), lengthScale (1.0; >1 slower), signal.
   */
  synthesize(text, opts = {}) {
    const { onChunk, signal } = opts;
    const o = {};
    for (const k of ["seed", "accent", "steps", "temperature", "lengthScale"]) if (opts[k] !== undefined) o[k] = opts[k];
    const chunks = [];
    const call = this._call({ type: "synth", text, opts: o }, (m, done) => {
      if (m.type === "chunk") { chunks.push(m); onChunk?.(m); }
      else if (m.type === "warning") console.warn("taigi-tts:", m.message, m.sentence);
      else if (m.type === "done") {
        const n = chunks.reduce((a, c) => a + c.audio.length + Math.round(c.pauseBefore * SAMPLE_RATE), 0);
        const audio = new Float32Array(n);
        let o2 = 0;
        for (const c of chunks) { o2 += Math.round(c.pauseBefore * SAMPLE_RATE); audio.set(c.audio, o2); o2 += c.audio.length; }
        done({ audio, sampleRate: SAMPLE_RATE, sentences: chunks.map((c) => ({ sentence: c.sentence, line: c.line })),
          timing: m.timing, cancelled: m.cancelled });
      }
    });
    signal?.addEventListener("abort", () => this._w.postMessage({ type: "cancel", id: call.id }), { once: true });
    return call.promise;
  }

  /**
   * Play through Web Audio as sentences arrive. Returns {stop(), done: Promise<result>}.
   * Pass an AudioContext as opts.audioContext to reuse one (create it in a click handler on iOS/Safari).
   */
  speak(text, opts = {}) {
    const ctx = opts.audioContext || new AudioContext();
    const ownCtx = !opts.audioContext;
    const ac = new AbortController();
    const sources = [];
    let at = 0;
    const done = this.synthesize(text, {
      ...opts, signal: ac.signal,
      onChunk: (c) => {
        if (ctx.state === "suspended") ctx.resume();
        const buf = ctx.createBuffer(1, c.audio.length, SAMPLE_RATE);
        buf.copyToChannel(c.audio, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        at = Math.max(at + c.pauseBefore, ctx.currentTime + 0.05);
        src.start(at);
        at += buf.duration;
        sources.push(src);
        opts.onChunk?.(c);
      },
    }).then(async (r) => {
      const left = at - ctx.currentTime;
      if (!ac.signal.aborted && left > 0) await new Promise((res) => setTimeout(res, left * 1000));
      if (ownCtx) ctx.close();
      return r;
    });
    return {
      done,
      stop: () => {
        ac.abort();
        for (const s of sources) { try { s.stop(); } catch { /* not started */ } }
      },
    };
  }

  dispose() {
    this._w?.terminate();
    this._w = null;
  }

  static toWav(audio, sampleRate = SAMPLE_RATE) { return toWav(audio, sampleRate); }
}

export { SAMPLE_RATE };
export default TaigiTTS;
