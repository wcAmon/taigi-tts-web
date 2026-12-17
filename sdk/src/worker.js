// The SDK's worker: downloads (and caches) the front-end data and models, builds the lexicon from the MOE spreadsheet, runs onnxruntime-web, streams audio.
import { TextFrontEnd } from "./text.js";
import { Synthesizer, SAMPLE_RATE } from "./synth.js";
import { openCache, dropOldCaches, fetchBytes, loadLexicon, builtLexiconKey, LEXICON_SOURCES } from "./store.js";

const BASE = new URL("./", import.meta.url).href;      // the folder the SDK is served from
const PAUSE_S = 0.3;

let fe = null, syn = null, ort = null, info = null;
const jobs = new Map();                                    // id -> {cancelled}

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

let debug = false;
const dbg = (step, extra) => { if (debug) post({ type: "debug", step, ...extra }); };

async function init(opts) {
  debug = !!opts.debug;
  const precision = opts.precision || "fp16";
  const backend = opts.backend || "wasm";
  const files = [
    ["ctx", `frontend/ctx.json`], ["seg", `frontend/seg.json`],
    ["meta", `models/acoustic.json`],
    ["encoder", `models/${precision}/encoder_c2.onnx`], ["flow", `models/${precision}/flow_c2.onnx`],
    ["vocos", `models/${precision}/vocos.onnx`],
  ];
  const t0 = performance.now();
  const manifest = await (await fetch(BASE + "manifest.json", { cache: "no-cache" })).json();
  const q = "?v=" + manifest.version;                     // versioned URLs: the HTTP cache never serves a stale file
  const ortFile = backend === "webgpu" ? "ort.webgpu.min.mjs" : "ort.wasm.min.mjs";
  const wasmBase = backend === "webgpu" ? "ort-wasm-simd-threaded.asyncify" : "ort-wasm-simd-threaded";
  const ortPromise = import(/* @vite-ignore */ BASE + "ort/" + ortFile + q);
  dropOldCaches(manifest.version);
  const cache = await openCache(manifest.version);
  // the lexicon: built once in this browser from the unmodified MOE spreadsheet, then cached
  const lexCached = !!(cache && await cache.match(builtLexiconKey(BASE, q)));
  const progress = Object.fromEntries([...files.map(([k, f]) => [f, [0, manifest.files[f] || 0]]),
    ...(lexCached ? [] : LEXICON_SOURCES.map((f) => [f, [0, manifest.files[f] || 0]]))]);
  let building = null;
  const report = () => {
    let a = 0, b = 0;
    for (const [x, y] of Object.values(progress)) { a += x; b += y; }
    post({ type: "progress", loaded: a, total: b, building });
  };
  const lexPromise = loadLexicon({ base: BASE, q, cache,
    onBytes: (f, got) => { progress[f][0] = got; report(); },
    onBuild: (fr) => { building = fr; report(); } });
  const data = Object.fromEntries(await Promise.all(files.map(async ([k, f]) => {
    const bytes = await fetchBytes(BASE + f + q, cache, (got) => { progress[f][0] = got; report(); });
    return [k, bytes];
  })));
  const { lexicon, built } = await lexPromise;
  const tDownload = performance.now() - t0;
  const dec = new TextDecoder();
  const json = (k) => JSON.parse(dec.decode(data[k]));
  dbg("downloaded", { ms: Math.round(tDownload), lexiconBuilt: built });
  fe = new TextFrontEnd({ lexicon, ctx: json("ctx"), seg: json("seg") });
  dbg("frontend ready");
  ort = await ortPromise;
  dbg("ort imported");
  ort.env.wasm.wasmPaths = { mjs: BASE + "ort/" + wasmBase + ".mjs" + q, wasm: BASE + "ort/" + wasmBase + ".wasm" + q };
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(opts.threads || 4, navigator.hardwareConcurrency || 4)) : 1;
  ort.env.wasm.numThreads = threads;
  const so = { executionProviders: backend === "webgpu" ? ["webgpu", "wasm"] : ["wasm"], graphOptimizationLevel: "all" };
  const sessions = {};
  for (const k of ["encoder", "flow", "vocos"]) {
    sessions[k] = await ort.InferenceSession.create(data[k], so);
    dbg("session " + k, { threads });
  }
  syn = new Synthesizer(ort, sessions, json("meta"));
  info = {
    version: manifest.version, precision, backend, threads, crossOriginIsolated: self.crossOriginIsolated, sampleRate: SAMPLE_RATE,
    loadMs: Math.round(performance.now() - t0), downloadMs: Math.round(tDownload), lexiconWords: fe.lex.words.size,
    lexiconBuilt: built,
  };
  // warm up: the first run of each session compiles kernels
  const warm = fe.tokens(fe.reading("你好。").line);
  await syn.synthesize(warm, { steps: 1 });
  dbg("warm");
  info.readyMs = Math.round(performance.now() - t0);
  return info;
}

async function synth(id, text, opts) {
  const job = { cancelled: false };
  jobs.set(id, job);
  const sentences = fe.sentences(text);
  const timing = { frontendMs: 0, acousticMs: 0, vocoderMs: 0, audioS: 0 };
  let index = 0;
  try {
    for (const s of sentences) {
      if (job.cancelled) break;
      let t = performance.now();
      const { line } = fe.reading(s, opts.accent || "moe");
      timing.frontendMs += performance.now() - t;
      if (!line.trim()) continue;
      let tokens;
      try {
        tokens = fe.tokens(line);
      } catch (e) {
        post({ type: "warning", id, sentence: s, line, message: e.message });
        continue;
      }
      t = performance.now();
      const { mel, frames } = await syn.mel(tokens, { seed: opts.seed ?? 1, steps: opts.steps ?? 10,
        temperature: opts.temperature ?? 0.667, lengthScale: opts.lengthScale ?? 1.0 });
      timing.acousticMs += performance.now() - t;
      if (job.cancelled) break;
      t = performance.now();
      const audio = await syn.vocode(mel, frames);
      timing.vocoderMs += performance.now() - t;
      const pause = index > 0 ? PAUSE_S : 0;
      timing.audioS += audio.length / SAMPLE_RATE + pause;
      post({ type: "chunk", id, index: index++, sentence: s, line, pauseBefore: pause, audio }, [audio.buffer]);
    }
    for (const k of ["frontendMs", "acousticMs", "vocoderMs"]) timing[k] = Math.round(timing[k]);
    post({ type: "done", id, cancelled: job.cancelled, timing });
  } finally {
    jobs.delete(id);
  }
}

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") post({ type: "ready", info: await init(m.opts || {}) });
    else if (m.type === "synth") await synth(m.id, m.text, m.opts || {});
    else if (m.type === "cancel") { const j = jobs.get(m.id); if (j) j.cancelled = true; }
    else if (m.type === "check") post({ type: "check", id: m.id, result: fe.check(m.text, m.accent || "moe") });
    else if (m.type === "tailo") {
      const sentences = fe.sentences(m.text).map((s) => ({ sentence: s, line: fe.reading(s, m.accent || "moe").line }));
      post({ type: "tailo", id: m.id, sentences });
    }
  } catch (e) {
    post({ type: "error", id: m.id, message: String(e && e.message || e) });
  }
};
