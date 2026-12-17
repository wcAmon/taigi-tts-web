// The text side alone (no models): Tâi-lô reading and input check, on the main thread or in Node.
//
//   import { TaigiText } from "https://<server>/taigi-tts/taigi-text.js";
//   const tx = await TaigiText.load();
//   const r = tx.check("我明天要去學校。");   // {ok, issues: [{type, level, text, index, length, message, suggestion?}]}
//   tx.tailo("我明仔載欲去學校。");           // [{sentence, line}]
//
// The first load in a browser downloads the MOE dictionary spreadsheet as published (kautian.ods, 4.5 MB) and builds
// the lexicon from it (1-3 s); the result stays in this browser's cache (Cache Storage), so later loads skip both.
import { TextFrontEnd } from "./text.js";
import { openCache, dropOldCaches, fetchBytes, loadLexicon } from "./store.js";

const BASE = new URL("./", import.meta.url).href;

export class TaigiText {
  /**
   * @param {object} [opts]
   * @param {string} [opts.base] where the SDK is served (default: next to this file; give it in Node)
   * @param {(p: {stage: "download"|"build", fraction: number}) => void} [opts.onProgress]
   */
  static async load({ base = BASE, onProgress = () => {} } = {}) {
    if (!base.endsWith("/")) base += "/";
    const manifest = await (await fetch(base + "manifest.json", { cache: "no-cache" })).json();
    const q = "?v=" + manifest.version;
    dropOldCaches(manifest.version);
    const cache = await openCache(manifest.version);
    const got = {};
    const total = (manifest.files["frontend/kautian.ods"] || 0) + (manifest.files["frontend/base.json"] || 0);
    const get = async (f) => JSON.parse(new TextDecoder().decode(await fetchBytes(base + "frontend/" + f + q, cache)));
    const [{ lexicon }, ctx, seg] = await Promise.all([
      loadLexicon({ base, q, cache,
        onBytes: (f, g) => { got[f] = g; onProgress({ stage: "download", fraction: total ? Object.values(got).reduce((a, b) => a + b, 0) / total : 0 }); },
        onBuild: (fraction) => onProgress({ stage: "build", fraction }) }),
      get("ctx.json"), get("seg.json")]);
    return new TaigiText({ lexicon, ctx, seg }, manifest.version);
  }

  /** from parsed data: {lexicon (as build-lexicon.js makes it), ctx, seg} */
  constructor(data, version = "local") {
    this.fe = new TextFrontEnd(data);
    this.version = version;
  }

  /** [{sentence, line}]: the numeric Tâi-lô the model is fed, per sentence */
  tailo(text, { accent = "moe" } = {}) {
    return this.fe.sentences(text).map((s) => ({ sentence: s, line: this.fe.reading(s, accent).line }));
  }

  /**
   * {ok, text, sentences: [{text, line, index}], issues, counts: {error, warning, info}}
   * ok is false when something would not be spoken (error). Issue: {type, level, text, index, length, sentence,
   * message, suggestion?, alternatives?, reading?}; index/length are UTF-16 offsets into text.normalize("NFC").
   */
  check(text, { accent = "moe" } = {}) {
    return this.fe.check(text, accent);
  }
}

export default TaigiText;
