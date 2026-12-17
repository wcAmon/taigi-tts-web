// Port of taigi_tts_lib/ctx_reader.py: the context reader (Reader + decide_line).
import { units as feUnits, segment, choose } from "./frontend.js";
import { toneless } from "./tailo.js";
import { CPS, NFC, isPunctCat, mostCommon, pyCmp } from "./util.js";

const FINAL_PAIRS = [["i", "u"], ["i", "ir"], ["u", "ir"], ["e", "ue"], ["e", "ere"], ["ue", "ere"], ["o", "ere"],
  ["uan", "un"], ["iunn", "ionn"], ["ng", "uinn"], ["inn", "uinn"], ["enn", "inn"], ["eh", "ih"]];
const INIT_RE = /^(tsh|ts|ph|th|kh|ng|p|b|m|t|n|l|k|g|h|s|j)?(.*)$/su;

function accentPair(a, b) {
  a = toneless(a); b = toneless(b);
  const ma = INIT_RE.exec(a), mb = INIT_RE.exec(b);
  const ia = ma[1] || "", fa = ma[2], ib = mb[1] || "", fb = mb[2];
  const setEq = (x, y, p, q) => (x === p && y === q) || (x === q && y === p);
  if (fa === fb && setEq(ia, ib, "j", "l")) return true;
  return ia === ib && FINAL_PAIRS.some(([x, y]) => (fa === x && fb === y) || (fa === y && fb === x) ||
    (x === y && fa === x && fb === x));
}

function moeVariant(lex, w, q, r) {
  const ranked = lex.ranked(w);
  for (let i = 0; i < ranked.length; i++) if (ranked[i][q] === r && lex.isMoeVariant(w, i)) return true;
  return false;
}

function accentOnly(lex, w, old, nu) {
  const diff = [];
  for (let q = 0; q < Math.min(old.length, nu.length); q++) if (old[q] !== nu[q]) diff.push([q, old[q], nu[q]]);
  return diff.length > 0 && diff.every(([q, a, b]) => accentPair(a, b) || moeVariant(lex, w, q, b));
}

function citation(lex, c, base, cache) {
  const k = c + "\u0000" + base;
  if (cache.has(k)) return cache.get(k);
  let out = null;
  for (const rd of lex.ranked(c)) {
    if (toneless(rd[0]) === base && !rd[0].endsWith("0")) { out = rd[0]; break; }
  }
  if (out === null && lex.single.has(c)) {
    for (const [r] of mostCommon(lex.single.get(c))) {
      if (toneless(r) === base && !r.endsWith("0")) { out = r; break; }
    }
  }
  cache.set(k, out);
  return out;
}

const wordChars = (w) => Array.from(w);

function canon(lex, w, rd, cache) {
  const cs = wordChars(w);
  return rd.map((r, q) => (r.endsWith("0") ? citation(lex, cs[q], toneless(r), cache) || r : r));
}

function candidates(lex, w, cache) {
  const out = [], seen = new Set();
  for (const rd of lex.ranked(w)) {
    const c = canon(lex, w, rd, cache);
    const key = c.join(" ");
    if (!seen.has(key)) { seen.add(key); out.push(c); }
  }
  return out;
}

const EXTRA_P = new Set("…—～~");

function ctxSequence(t, us) {
  const start = new Map(us.map((u, n) => [u[1], n]));
  const seq = [], idx = new Array(us.length).fill(0);
  let k = 0;
  while (k < t.n) {
    if (start.has(k)) {
      const n = start.get(k), u = us[n];
      idx[n] = seq.length;
      seq.push(u[0] === "H" ? u[3] : u[0] === "L" ? "Ⓛ" : "Ⓓ");
      k += u[0] !== "H" ? u[2] : 1;
      continue;
    }
    const c = t.cs[k];
    let tok = null;
    if (c === "？" || c === "?") tok = "Ⓠ";
    else if (isPunctCat(c) || EXTRA_P.has(c)) tok = "Ⓟ";
    if (tok && !(seq.length && (seq[seq.length - 1] === "Ⓟ" || seq[seq.length - 1] === "Ⓠ") && tok === "Ⓟ")) seq.push(tok);
    k += 1;
  }
  return [seq, idx];
}

const at = (seq, i) => (i >= 0 && i < seq.length ? seq[i] : i < 0 ? "^" : "$");

function featsWord(seq, a, b, lw, rw) {
  const L1 = at(seq, a - 1), L2 = at(seq, a - 2), L3 = at(seq, a - 3);
  const R1 = at(seq, b), R2 = at(seq, b + 1), R3 = at(seq, b + 2);
  return ["L1=" + L1, "L2=" + L2, "L3=" + L3, "R1=" + R1, "R2=" + R2, "R3=" + R3, "L2L1=" + L2 + L1,
    "R1R2=" + R1 + R2, "LW=" + lw, "RW=" + rw, "L1R1=" + L1 + R1];
}

function featsSyl(seq, i, c, w, q, Ln, lw, rw, lex0) {
  const L1 = at(seq, i - 1), L2 = at(seq, i - 2), R1 = at(seq, i + 1), R2 = at(seq, i + 2);
  const end = R1 === "Ⓟ" || R1 === "Ⓠ" || R1 === "$" ? "1" : "0";
  const lwx = q === 0 ? lw : "IN";
  const rwx = q === Ln - 1 ? rw : "IN";
  const base = [["L1", L1], ["R1", R1], ["L2L1", L2 + L1], ["R1R2", R1 + R2], ["LW", lwx], ["RW", rwx], ["end", end],
    ["q", `${q}/${Ln}`], ["lex0", lex0], ["w", w]];
  const out = ["c=" + c];
  for (const [k, v] of base) if (k !== "w") out.push(k + "=" + v);
  for (const [k, v] of base) out.push("c|" + c + "|" + k + "=" + v);
  return out;
}

function softmax(z) {
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  let s = 0;
  for (const x of e) s += x;
  return e.map((x) => x / s);
}

export class Reader {
  constructor(m) {
    this.A = m.A;
    this.B = m.B;
    this.cfg = m.configs;
    this.on = {};
    for (const [a, c] of Object.entries(m.configs)) this.on[a] = [new Set(c.A_on), new Set(c.B_on)];
    this.version = m.version || "?";
  }
  scoreA(w, feats, src) {
    const mdl = this.A[w];
    const z = mdl.intercept.slice();
    const coef = mdl.coef;
    for (const f of feats.concat(["src=" + src])) {
      const ws = Object.prototype.hasOwnProperty.call(coef, f) ? coef[f] : null;
      if (ws && ws.length) for (let k = 0; k < z.length; k++) z[k] += ws[k];
    }
    return z.length > 1 ? softmax(z) : [1.0];
  }
  scoreB(feats, c, src) {
    let z = this.B.intercept;
    const coef = this.B.coef;
    for (const f of feats.concat(["src=" + src, "c|" + c + "|src=" + src])) {
      if (Object.prototype.hasOwnProperty.call(coef, f)) z += coef[f];
    }
    return 1.0 / (1.0 + Math.exp(-z));
  }
}

/** -> [units, segs] as ctx_reader.decide_line with a reader. */
export function decideLine(lex, text, reader, accent = "moe", cache = new Map()) {
  const t = new CPS(NFC(text));
  const us = feUnits(t.s);
  const [seq, idx] = ctxSequence(t, us);
  const units = [], segs = [];
  let k = 0;
  while (k < us.length) {
    const u = us[k];
    if (u[0] === "L") { units.push({ kind: "L", char: u[3], v11: u[3], pred: u[3], seg: null, off: u[1] }); k++; continue; }
    if (u[0] === "D") { units.push({ kind: "D", char: u[3], v11: null, pred: null, seg: null, off: u[1], n: u[2] }); k++; continue; }
    let j = k;
    while (j < us.length && us[j][0] === "H" && (j === k || us[j][1] === us[j - 1][1] + 1)) j++;
    const chars = us.slice(k, j).map((x) => x[3]);
    for (const [i, Ln] of segment(lex, chars)) {
      const w = chars.slice(i, i + Ln).join("");
      let [rd, info] = choose(lex, w);
      let amb = false;
      if (rd === null && info.alt && info.alt.length) { rd = info.alt[0].split(" "); amb = true; }
      const ok = rd !== null && rd.length === Ln;
      const sn = segs.length;
      segs.push({ units: Array.from({ length: Ln }, (_, x) => units.length + x), word: w, rd11: ok ? rd : null,
        amb, info, run: [k, j] });
      for (let q = 0; q < Ln; q++) {
        units.push({ kind: "H", char: chars[i + q], v11: ok ? rd[q] : null, pred: ok ? rd[q] : null, seg: sn, q, amb,
          off: us[k + i + q][1] });
      }
    }
    k = j;
  }
  segs.forEach((s, sn) => {
    const a = idx[s.units[0]], b = idx[s.units[s.units.length - 1]] + 1;
    s.a = a; s.b = b;
    const sameRun = (o) => o && o.run[0] === s.run[0] && o.run[1] === s.run[1];
    const prevOk = sn > 0 && sameRun(segs[sn - 1]);
    const nextOk = sn + 1 < segs.length && sameRun(segs[sn + 1]);
    s.lw = prevOk ? segs[sn - 1].word : at(seq, a - 1);
    s.rw = nextOk ? segs[sn + 1].word : at(seq, b);
  });
  for (const s of segs) {
    if (s.rd11 === null) continue;
    s.c11 = canon(lex, s.word, s.rd11, cache);
    s.cands = candidates(lex, s.word, cache);
    s.fa = featsWord(seq, s.a, s.b, s.lw, s.rw);
  }
  const [onA, onB] = reader.on[accent] || [new Set(), new Set()];
  const cfg = reader.cfg[accent] || {};
  const src = cfg.src || "cv";
  const tauA = cfg.tauA ?? 0.0, tauB = cfg.tauB ?? 0.5;
  for (const s of segs) {
    if (s.rd11 === null) continue;
    const w = s.word;
    let rd = s.rd11.slice();
    if (onA.has(w) && s.cands.length > 1) {
      const mdl = reader.A[w];
      const p = reader.scoreA(w, s.fa, src);
      const allowed = new Set(s.cands.map((c) => c.join(" ")));
      const pairs = [];
      for (let i = 0; i < Math.min(p.length, mdl.classes.length); i++) if (allowed.has(mdl.classes[i])) pairs.push([p[i], mdl.classes[i]]);
      if (mdl.classes.some((cl) => allowed.has(cl)) && pairs.length) {
        let best = pairs[0];
        for (const x of pairs.slice(1)) if (x[0] > best[0] || (x[0] === best[0] && pyCmp(x[1], best[1]) > 0)) best = x;
        const [pk, cl] = best;
        const nu = cl.split(" ");
        if (pk >= tauA) s.resolvedA = true;
        const same = nu.length === s.c11.length && nu.every((x, q) => x === s.c11[q]);
        if (!same && pk >= tauA && !(accent === "moe" && accentOnly(lex, w, s.c11, nu))) {
          rd = rd.map((r, q) => (s.c11[q] === nu[q] ? r : nu[q]));
          s.changedA = true;
        }
      }
    }
    const Ln = rd.length;
    s.units.forEach((un, q) => {
      const u = units[un];
      u.fb = featsSyl(seq, idx[un], u.char, w, q, Ln, s.lw, s.rw, rd[q].endsWith("0") ? "1" : "0");
      if (onB.has(u.char)) {
        const pl = reader.scoreB(u.fb, u.char, src);
        const b = toneless(rd[q]);
        if (pl >= tauB) rd[q] = b + "0";
        else if (rd[q].endsWith("0")) rd[q] = citation(lex, u.char, b, cache) || rd[q];
      }
      u.pred = rd[q];
    });
  }
  return [units, segs];
}
