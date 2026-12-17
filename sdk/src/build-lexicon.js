// The lexicon, built where it is used: a port of upstream frontend.build("clean", g5=...) (load_moe, then the
// non-MOE sources, usage_stats, G3b, G5's sentence entries) and of export/dump_frontend.py's ranking.
// The MOE part comes from the unmodified kautian.ods (ods.js); the rest from base.json, the non-MOE sources already
// aligned (台華線頂 CC BY-SA 4.0, iTaigi CC0, Common Voice CC0, G3b rows CC BY-SA 4.0).
// -> {version, words: {han: [prio, skip, [readings ranked], [moe 又/俗 variant idx]]}, single: {char: [[r, n]...]}}
import { readOds } from "./ods.js";
import { units, segment } from "./frontend.js";
import { syllablesOf, toneless, TailoError } from "./tailo.js";
import { NFC, cpLen, pyStrip } from "./util.js";

export const MOE_SHEETS = ["詞目", "又唸作", "俗唸作", "異用字", "名", "漢字羅馬字對應", "例句"];
const PRIORITY = { moe: 0, cv: 1, taihoa: 2, itaigi: 3, nc: 4, g3b: 5 };
const NUM = [["一", "tsi̍t"], ["兩", "nn̄g"], ["三", "sann"], ["四", "sì"], ["五", "gōo"], ["六", "la̍k"], ["七", "tshit"],
  ["八", "peh"], ["九", "káu"]];

const stripBrackets = (s) => pyStrip(s.replace(/【[^】]*】|\([^)]*\)|（[^）]*）/g, ""));

class Builder {
  constructor() {
    this.words = new Map();     // han -> Map(reading "a b" -> {src: Set, tag: Set, n})
    this.single = new Map();    // char -> Map(reading -> n)
    this.sentences = [];        // [chars[], readings[], src]
  }
  add(han, readings, src, tag = "", n = 1) {
    han = NFC(han);
    const L = cpLen(han);
    if (!han || L !== readings.length || L > 40) return;
    let w = this.words.get(han);
    if (!w) this.words.set(han, (w = new Map()));
    const key = readings.join(" ");
    let d = w.get(key);
    if (!d) w.set(key, (d = { src: new Set(), tag: new Set(), n: 0 }));
    d.src.add(src); d.n += n;
    if (tag) d.tag.add(tag);
  }
  addHanlo(hanlo, lomaji, src, tag = "", sentence = false) {
    let us, ref;
    try {
      us = units(hanlo);
      ref = syllablesOf(lomaji, src === "cv");
    } catch (e) {
      if (e instanceof TailoError) return false;
      throw e;
    }
    if (us.length !== ref.length || !us.length || us.some((u) => u[0] === "D")) return false;
    for (let k = 0; k < us.length; k++) if (us[k][0] === "L" && toneless(us[k][3]) !== toneless(ref[k])) return false;
    const chars = [], refs = [];
    for (let k = 0; k < us.length; k++) if (us[k][0] === "H") { chars.push(us[k][3]); refs.push(ref[k]); }
    if (sentence) this.sentences.push([chars, refs, src]);
    else if (chars.length === us.length) this.add(chars.join(""), refs, src, tag);
    return true;
  }
}

function loadMoe(b, sheets) {
  const rows = (name) => sheets[name].slice(1);            // the first row is the header
  const byid = new Map();
  for (const row of rows("詞目")) {
    if (row.length < 4) continue;
    const wid = row[0], han = stripBrackets(row[2]);
    const alts = row[3].split("/").map(pyStrip).filter(Boolean);
    alts.forEach((a0, k) => {
      const m = /^【([^】]*)】/.exec(a0);
      const tag = m ? m[1] : "";
      const a = pyStrip(a0.replace(/【[^】]*】/g, ""));
      if (b.addHanlo(han, a, "moe", (k === 0 ? "primary" : "alt") + (tag ? ":" + tag : ""))) {
        if (!byid.has(wid)) byid.set(wid, []);
        byid.get(wid).push(a);
      }
    });
  }
  for (const [name, tag] of [["又唸作", "又"], ["俗唸作", "俗"]]) {
    for (const row of rows(name)) if (row.length >= 3) for (const a of row[2].split("/")) b.addHanlo(stripBrackets(row[1]), a, "moe", tag);
  }
  for (const row of rows("異用字")) {
    if (row.length >= 3 && byid.has(row[0])) for (const a of byid.get(row[0])) b.addHanlo(stripBrackets(row[2]), a, "moe", "異用字");
  }
  for (const row of rows("名")) {
    if (row.length >= 2 && cpLen(row[0]) === 1) {
      const tag = "char" + (row.length > 3 && row[3] ? ":" + row[3] : "") + (row.length > 2 && row[2] ? ":" + row[2] : "");
      b.addHanlo(row[0], row[1], "moe", tag);
    }
  }
  for (const row of rows("漢字羅馬字對應")) {
    if (row.length >= 2) b.addHanlo(row[0].replaceAll("--", ""), row[1].replaceAll("--", ""), "moe", "對應");
  }
  for (const row of rows("例句")) if (row.length >= 5) b.addHanlo(row[3], row[4], "moe", "", true);
}

function minPrio(cands) {
  let p = Infinity;
  for (const d of cands.values()) for (const s of d.src) p = Math.min(p, PRIORITY[s]);
  return p;
}

/** frontend.usage_stats: free-standing readings of single characters in the aligned sentences */
async function usageStats(b, tick) {
  b.single.clear();
  const prio = new Map();
  for (const [w, c] of b.words) prio.set(w, minPrio(c));
  const lex = { has: (w) => prio.has(w), prio: (w) => prio.get(w) };
  let k = 0;
  for (const [chars, refs] of b.sentences) {
    for (const [i, L] of segment(lex, chars)) {
      if (L !== 1) continue;
      let st = b.single.get(chars[i]);
      if (!st) b.single.set(chars[i], (st = new Map()));
      st.set(refs[i], (st.get(refs[i]) || 0) + 1);
    }
    if (++k % 2000 === 0) await tick();
  }
}

/** frontend_norm/g3b.py add() */
function g3b(b, rows) {
  const hdr = rows[0];
  for (const r of rows.slice(1)) {
    const d = Object.fromEntries(hdr.map((h, i) => [h, r[i]]));
    if (d.kind === "variant") {
      for (const [rd, info] of b.words.get(d.tailo) || []) b.add(d.han, rd.split(" "), "g3b", "variant", info.n);
    } else {
      b.add(d.han, syllablesOf(d.tailo), "g3b", d.prefer === "1" ? "prefer" : "word");
    }
  }
  for (const [c, r] of NUM) {
    for (const [unit, ur] of [["千萬", ["tshing1", "ban7"]], ["百萬", ["pah4", "ban7"]]]) {
      const w = c + unit;
      if (!b.words.has(w)) b.add(w, [...syllablesOf(r), ...ur], "g3b", "number");
    }
  }
  for (const [c, st] of [...b.single]) {
    if (!b.words.has(c) && cpLen(c) === 1) for (const [rd, n] of st) b.add(c, [rd], "g3b", "usage", n);
  }
}

function rankKey(d) {
  const moePrimary = d.src.has("moe") && [...d.tag].some((t) => t.startsWith("primary"));
  const prefer = d.src.has("g3b") && d.tag.has("prefer");
  let p = Infinity;
  for (const s of d.src) p = Math.min(p, PRIORITY[s]);
  return [prefer ? -1 : moePrimary ? 0 : 1, p, -d.src.size, -d.n];
}
const cmpKey = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

/**
 * @param {Uint8Array} ods  kautian.ods as published
 * @param {object} base     base.json
 * @param {(stage: string, fraction: number) => void} [onProgress]
 */
export async function buildLexicon(ods, base, onProgress = () => {}) {
  let last = performance.now();
  const tick = async () => {                               // let a page breathe on a long build
    if (performance.now() - last > 30) { await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }
  };
  const sheets = await readOds(ods, MOE_SHEETS, (f) => onProgress("ods", f));
  onProgress("lexicon", 0);
  const b = new Builder();
  loadMoe(b, sheets);
  await tick();
  const SRC = base.src;
  for (const [han, rd, s, tag] of base.adds) b.add(han, rd.split(" "), SRC[s], tag);
  for (const [chars, rd, s] of base.sentences) b.sentences.push([Array.from(chars), rd.split(" "), SRC[s]]);
  onProgress("lexicon", 0.3);
  await tick();
  await usageStats(b, tick);
  onProgress("lexicon", 0.8);
  g3b(b, base.g3b);
  const skip = new Set();
  for (const k of base.cvMulti) {
    const c = b.words.get(k);
    if (c && [...c.values()].every((d) => [...d.src].every((s) => s === "cv"))) skip.add(k);
  }
  const words = {};
  for (const [w, cands] of b.words) {
    const ranked = [...cands.entries()].map(([rd, d]) => [rd, d, rankKey(d)]).sort((x, y) => cmpKey(x[2], y[2]));
    const variants = [];
    ranked.forEach(([, d], k) => { if (d.src.has("moe") && (d.tag.has("又") || d.tag.has("俗"))) variants.push(k); });
    words[w] = [minPrio(cands), skip.has(w) ? 1 : 0, ranked.map((x) => x[0]), variants];
  }
  const single = {};
  for (const [c, st] of b.single) single[c] = [...st];
  onProgress("lexicon", 1);
  return { version: base.version, words, single };
}
