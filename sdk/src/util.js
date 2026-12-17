// Python-compatible string helpers. Python indexes strings by code point; JS by UTF-16 unit.
// The front end does its offset arithmetic on code-point arrays (CPS) so offsets match the Python.
import { ISDIGIT, COMBINING, CAT_P, ISSPACE, DECIMAL_ZEROS } from "./tables.js";

function inRanges(ranges, cp) {
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = ranges[mid];
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
}

const cpOf = (c) => c.codePointAt(0);
export const isDigit = (c) => !!c && inRanges(ISDIGIT, cpOf(c));          // str.isdigit, one char
export const isCombining = (c) => !!c && inRanges(COMBINING, cpOf(c));    // unicodedata.combining(c) != 0
export const isPunctCat = (c) => !!c && inRanges(CAT_P, cpOf(c));         // category(c).startswith("P")
export const isSpace = (c) => !!c && inRanges(ISSPACE, cpOf(c));          // str.isspace, one char

const ZEROS = DECIMAL_ZEROS;
/** int() of a string of Unicode decimal digits (\d in a Python str pattern). */
export function pyInt(s) {
  let n = 0;
  for (const c of s) {
    const cp = cpOf(c);
    let v = -1;
    for (const z of ZEROS) if (cp >= z && cp <= z + 9) { v = cp - z; break; }
    if (v < 0) throw new Error(`invalid literal for int(): ${s}`);
    n = n * 10 + v;
  }
  return n;
}

/** str.split() with no argument: split on runs of Python whitespace, drop empties. */
export function pySplit(s) {
  const out = [];
  let cur = "";
  for (const c of s) {
    if (isSpace(c)) { if (cur) out.push(cur); cur = ""; } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

export function pyStrip(s) {
  const a = Array.from(s);
  let i = 0, j = a.length;
  while (i < j && isSpace(a[i])) i++;
  while (j > i && isSpace(a[j - 1])) j--;
  return a.slice(i, j).join("");
}

export const NFC = (s) => s.normalize("NFC");
export const NFD = (s) => s.normalize("NFD");
export const cpLen = (s) => { let n = 0; for (const _ of s) n++; return n; };

/** A string seen as code points, with UTF-16 <-> code point offset maps for sticky regex matching. */
export class CPS {
  constructor(s) {
    this.s = s;
    this.cs = Array.from(s);
    this.n = this.cs.length;
    this.u16 = new Int32Array(this.n + 1);          // code point index -> UTF-16 index
    this.cp = new Int32Array(s.length + 1).fill(-1); // UTF-16 index -> code point index
    let u = 0;
    for (let k = 0; k < this.n; k++) {
      this.u16[k] = u; this.cp[u] = k; u += this.cs[k].length;
    }
    this.u16[this.n] = u; this.cp[u] = this.n;
  }
  at(k) { return k >= 0 && k < this.n ? this.cs[k] : ""; }
  slice(a, b) {
    a = Math.max(0, a); b = b === undefined ? this.n : Math.min(this.n, b);
    return a < b ? this.cs.slice(a, b).join("") : "";
  }
  /** pattern.match(string, pos) for a sticky (/y) regex; returns {m, start, end} in code points or null. */
  matchAt(re, k) {
    re.lastIndex = this.u16[k];
    const m = re.exec(this.s);
    if (!m) return null;
    return { m, start: k, end: this.cp[re.lastIndex] };
  }
  /** re.finditer: a global (/g) regex; yields {m, start, end} in code points. */
  *finditer(re) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(this.s)) !== null) {
      if (m[0] === "") { re.lastIndex++; continue; }
      yield { m, start: this.cp[m.index], end: this.cp[m.index + m[0].length] };
    }
  }
}

/** Counter.most_common(): count desc, ties in insertion order. entries: [[key, n], ...] */
export function mostCommon(entries) {
  return entries.map((e, i) => [e[0], e[1], i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([k, n]) => [k, n]);
}

/** Counter built by iterating (key, n) pairs in order; returns [[key, total], ...] in first-insertion order. */
export function counter(pairs) {
  const m = new Map();
  for (const [k, n] of pairs) m.set(k, (m.get(k) || 0) + n);
  return [...m.entries()];
}

/** Python string comparison (by code point). */
export function pyCmp(a, b) {
  const A = Array.from(a), B = Array.from(b);
  for (let i = 0; i < Math.min(A.length, B.length); i++) {
    const x = A[i].codePointAt(0), y = B[i].codePointAt(0);
    if (x !== y) return x < y ? -1 : 1;
  }
  return A.length - B.length;
}

export class PyError extends Error {
  constructor(type, msg) { super(msg); this.pyType = type; }
}
