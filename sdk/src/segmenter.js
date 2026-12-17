// Port of taigi_tts_lib/frontend_seg/segmenter.py: the boundary model (variant B: grouping only) and fed_line.
import { rewrite } from "./normalize.js";
import { decideLine } from "./ctx.js";
import { CPS, NFC, cpLen } from "./util.js";

const PUNCT = new Set("，。？！、；：,.?!;:「」『』“”\"'()（）《》〈〉…—～~");
const MAXW = 12;

function longestEnd(lex, cs, i) {
  for (let Ln = Math.min(MAXW, i); Ln > 1; Ln--) {
    const w = cs.slice(i - Ln, i).join("");
    if (lex.has(w) && !lex.skip(w)) return w;
  }
  return "";
}

function longestStart(lex, cs, i) {
  for (let Ln = Math.min(MAXW, cs.length - i); Ln > 1; Ln--) {
    const w = cs.slice(i, i + Ln).join("");
    if (lex.has(w) && !lex.skip(w)) return w;
  }
  return "";
}

function span(lex, cs, i) {
  let best = "", bestLen = 0;
  for (let a = Math.max(0, i - MAXW + 1); a < i; a++) {
    for (let b = Math.min(cs.length, a + MAXW); b > i; b--) {
      if (b - a <= bestLen) break;
      const w = cs.slice(a, b).join("");
      if (lex.has(w) && !lex.skip(w)) { best = w; bestLen = b - a; break; }
    }
  }
  return best;
}

function spanStart(cs, i, sp) {
  const n = cpLen(sp);
  for (let a = Math.max(0, i - n + 1); a < i; a++) if (cs.slice(a, a + n).join("") === sp) return a;
  return i - 1;
}

function feats(lex, cs, i, src) {
  const a = cs[i - 1], b = cs[i];
  const a2 = i >= 2 ? cs[i - 2] : "^";
  const b2 = i + 1 < cs.length ? cs[i + 1] : "$";
  const le = longestEnd(lex, cs, i), ls = longestStart(lex, cs, i), sp = span(lex, cs, i);
  const nle = cpLen(le), nls = cpLen(ls), nsp = cpLen(sp);
  const f = ["a=" + a, "b=" + b, "ab=" + a + b, "a2=" + a2 + a, "b2=" + b + b2, "a2b=" + a2 + a + b, "ab2=" + a + b + b2,
    "Le=" + Math.min(nle, 4), "Ls=" + Math.min(nls, 4), "Sp=" + Math.min(nsp, 5),
    "LeLs=" + Math.min(nle, 3) + Math.min(nls, 3)];
  if (sp) {
    f.push("spw=" + sp);
    f.push("spi=" + Math.min(i - spanStart(cs, i, sp), 3) + "/" + Math.min(nsp, 5));
  }
  if (le) f.push("le=" + le);
  if (ls) f.push("ls=" + ls);
  f.push("src=" + src);
  return f;
}

export class Grouper {
  constructor(m) {
    this.coef = m.coef;
    this.b0 = m.intercept;
    this.tau = m.tau;
    this.src = m.src || "ss";
    this.version = m.version || "?";
  }
  p(lex, cs, i) {
    let z = this.b0;
    for (const f of feats(lex, cs, i, this.src)) {
      if (Object.prototype.hasOwnProperty.call(this.coef, f)) z += this.coef[f];
    }
    return 1.0 / (1.0 + Math.exp(-z));
  }
  probs(lex, cs) {
    const out = [null];
    for (let i = 1; i < cs.length; i++) out.push(this.p(lex, cs, i));
    return out;
  }
}

const LEN_RE = /[^\s\-，。？！、；：,.?!;:「」“”"]+/uy;

function lenOf(t2, u) {
  if (u.kind === "H") return 1;
  const m = t2.matchAt(LEN_RE, u.off);
  return m ? m.end - m.start : 1;
}

function boundaries(lex, g, units, t2, spans) {
  const n = units.length;
  const out = new Array(n).fill(true);
  const runs = [];
  let cur = [];
  units.forEach((u, k) => {
    if (u.kind === "H" && cur.length && units[cur[cur.length - 1]].off + 1 === u.off) cur.push(k);
    else {
      if (cur.length) runs.push(cur);
      cur = u.kind === "H" ? [k] : [];
    }
  });
  if (cur.length) runs.push(cur);
  for (const run of runs) {
    const cs = run.map((k) => units[k].char);
    const pr = g.probs(lex, cs);
    for (let j = 1; j < run.length; j++) out[run[j]] = pr[j] >= g.tau;
  }
  const spanWord = new Map();
  spans.forEach((sp, nSp) => {
    let pos = sp[0];
    t2.slice(sp[0], sp[1]).split(" ").forEach((w, nW) => {
      const wc = new CPS(w);
      for (const m of wc.finditer(/[^-]+/gu)) spanWord.set(pos + m.start, nSp + ":" + nW);
      pos += wc.n + 1;
    });
  });
  for (let k = 1; k < n; k++) {
    const u = units[k - 1], v = units[k];
    if (u.kind === "L" && v.kind === "L") {
      const ku = spanWord.get(u.off), kv = spanWord.get(v.off);
      if (ku !== undefined || kv !== undefined) out[k] = ku !== kv;
      else {
        const gap = t2.slice(u.off + lenOf(t2, u), v.off);
        out[k] = !(gap && Array.from(gap).every((c) => c === "-"));
      }
    } else if (u.kind !== v.kind) out[k] = true;
    if (v.pred && v.pred.endsWith("0") && u.pred) {
      const a = u.off + lenOf(t2, u);
      if (!Array.from(t2.slice(a, v.off)).some((c) => PUNCT.has(c))) out[k] = false;
    }
  }
  out[0] = true;
  return out;
}

const PUN = /[，。？！、；：,.?!;:「」“”"]+/gu;
const COMMA_LIKE = new Set("，、；：,;:「」“”\"");

function punctMarks(t2, spans) {
  const marks = [];
  for (const m of t2.finditer(PUN)) {
    if (spans.some((sp) => sp[0] <= m.start && m.start < sp[1])) continue;
    const ch = Array.from(m.m[0])[0];
    marks.push([m.start, COMMA_LIKE.has(ch) ? "," : ch.replace("。", ".").replace("？", "?").replace("！", "!")]);
  }
  return marks;
}

function buildLine(units, bounds, t2, spans) {
  const marks = punctMarks(t2, spans);
  const words = [];
  let prevOk = false;
  units.forEach((u, k) => {
    const r = u.pred;
    if (u.kind === "D" || r === null || r === undefined) { prevOk = false; return; }
    if (words.length && prevOk && !bounds[k]) {
      const syls = words[words.length - 1][1];
      if (r.endsWith("0")) syls[syls.length - 1] = syls[syls.length - 1] + "--" + r.slice(0, -1) + "1";
      else syls.push(r);
    } else words.push([u.off, [r]]);
    prevOk = true;
  });
  const out = [];
  let mi = 0;
  for (const [off, syls] of words) {
    while (mi < marks.length && marks[mi][0] < off) {
      if (out.length) out[out.length - 1] += marks[mi][1];
      mi++;
    }
    out.push(syls.join("-"));
  }
  while (mi < marks.length) {
    if (out.length) out[out.length - 1] += marks[mi][1];
    mi++;
  }
  return out.join(" ");
}

/** -> {line, t2, spans}: the model's input line for one sentence. */
export function fedLine(lex, grouper, reader, text, accent = "moe") {
  const t = NFC(text);
  const [t2s, spans] = rewrite(t);
  const [units] = decideLine(lex, t2s, reader, accent);
  const t2 = new CPS(t2s);
  const bounds = boundaries(lex, grouper, units, t2, spans);
  return { line: buildLine(units, bounds, t2, spans), t2: t2s, spans };
}
