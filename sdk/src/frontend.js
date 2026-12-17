// Port of taigi_tts_lib/frontend.py: units, segment, choose (on the lexicon dumped by export/dump_frontend.py).
import { syllablesOf, toneless, TailoError } from "./tailo.js";
import { CPS, NFC, isDigit, mostCommon, counter, cpLen } from "./util.js";

export const MAXLEN = 12;

export function isHanlike(c) {
  const o = c.codePointAt(0);
  return (0x3400 <= o && o <= 0x9fff) || (0x20000 <= o && o <= 0x3134f) || (0xf900 <= o && o <= 0xfaff) ||
    (0xe000 <= o && o <= 0xf8ff) || (0x3105 <= o && o <= 0x312f) || (0x31a0 <= o && o <= 0x31bf) || c === "〇";
}

const L = "A-Za-zÀ-ɏ\\u0300-\\u036fḀ-ỿⁿ\\u0358";
const LATIN_RE = new RegExp(`[${L}]+(?:-+[${L}]+)*`, "uy");

/** text -> [[kind, start, length, value]]: H han char, L Latin syllable (numeric), D digit run. */
export function units(text, allowPoj = true) {
  const t = new CPS(NFC(text));
  const out = [];
  let k = 0;
  while (k < t.n) {
    const c = t.cs[k];
    if (isHanlike(c)) { out.push(["H", k, 1, c]); k += 1; continue; }
    const m = t.matchAt(LATIN_RE, k);
    if (m) {
      const run = m.m[0];
      let syls;
      try {
        syls = syllablesOf(run, allowPoj);
      } catch (e) {
        if (!(e instanceof TailoError)) throw e;
        k = m.end; continue;
      }
      let pos = k;
      const pieces = run.split(/-+/);
      for (let i = 0; i < Math.min(pieces.length, syls.length); i++) {
        const plen = cpLen(pieces[i]);
        out.push(["L", pos, plen, syls[i]]); pos += plen + 1;
      }
      k = m.end; continue;
    }
    if (isDigit(c)) {
      let j = k;
      while (j < t.n && isDigit(t.cs[j])) j++;
      out.push(["D", k, j - k, t.slice(k, j)]); k = j; continue;
    }
    k += 1;
  }
  return out;
}

/** The lexicon: words {han: [prio, skip, [readings ranked], [moe variant idx]]}, single {char: [[r, n]...]} */
export class Lexicon {
  constructor(data) {
    this.words = new Map(Object.entries(data.words));
    this.single = new Map(Object.entries(data.single));
    this.version = data.version;
  }
  has(w) { return this.words.has(w); }
  prio(w) { return this.words.get(w)[0]; }
  skip(w) { return this.words.get(w)[1] === 1; }
  /** ranked readings as arrays of syllables */
  ranked(w) {
    const e = this.words.get(w);
    if (!e) return [];
    if (!e._r) e._r = e[2].map((s) => s.split(" "));
    return e._r;
  }
  isMoeVariant(w, idx) { const e = this.words.get(w); return !!e && e[3].includes(idx); }
}

/** DP over a Han run (array of chars): [[start, length]]. Fewest words; ties to higher-priority sources. */
export function segment(lex, chars) {
  const n = chars.length;
  const best = new Array(n + 1).fill(Infinity), back = new Array(n + 1).fill(null);
  best[0] = 0.0;
  for (let i = 0; i < n; i++) {
    if (best[i] === Infinity) continue;
    for (let Ln = 1; Ln <= Math.min(MAXLEN, n - i); Ln++) {
      const w = chars.slice(i, i + Ln).join("");
      let c;
      if (lex.has(w)) c = 1.0 + 0.01 * lex.prio(w);
      else if (Ln === 1) c = 3.0;
      else continue;
      if (best[i] + c < best[i + Ln] - 1e-12) { best[i + Ln] = best[i] + c; back[i + Ln] = [i, Ln]; }
    }
  }
  const segs = [];
  let k = n;
  while (k > 0) { const [i, Ln] = back[k]; segs.push([i, Ln]); k = i; }
  return segs.reverse();
}

/** -> [readings array | null, info] as frontend.choose (min_share 0.8, min_n 3). */
export function choose(lex, word) {
  if (!lex.has(word)) return [null, { oov: 1 }];
  const ranked = lex.ranked(word);
  if (ranked.length === 1) return [ranked[0], {}];
  const alts = ranked.map((r) => r.join(" "));
  if (cpLen(word) > 1) return [ranked[0], { alt: alts.slice(1) }];
  const st = lex.single.get(word);
  if (st && st.length) {
    const tot = st.reduce((a, [, n]) => a + n, 0);
    const [top, nTop] = mostCommon(st)[0];
    if (tot >= 3 && nTop / tot >= 0.8) return [[top], { src: "usage", alt: alts.filter((a) => a !== top) }];
    const base = counter(st.map(([r, n]) => [toneless(r), n]));
    const [b, nb] = mostCommon(base)[0];
    if (tot >= 3 && nb / tot >= 0.8) {
      const cit = st.filter(([r]) => toneless(r) === b && !r.endsWith("0"));
      if (cit.length) {
        const [c1, nc1] = mostCommon(cit)[0];
        const sum = cit.reduce((a, [, n]) => a + n, 0);
        if (nc1 / sum >= 0.8) return [[c1], { src: "usage", alt: alts.filter((a) => a !== c1).concat([b + "0"]) }];
      }
    }
  }
  return [null, { amb: 1, alt: alts }];
}
