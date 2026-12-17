// Port of taigi_tts_lib/frontend_norm/normalize.py: rewrite() (numbers, times, dates, money, acronyms -> Tâi-lô).
import { CPS, NFC, isDigit, pyInt, PyError } from "./util.js";

const EVERY = ["khòng", "it", "jī", "sann", "sì", "gōo", "la̍k", "tshit", "peh", "káu"].map(NFC);
const LIT = ["khòng", "it", "jī", "sam", "sù", "ngóo", "lio̍k", "tshit", "pat", "kiú"].map(NFC);
const LETTERS = {
  A: "e", B: "bi", C: "si", D: "ti", E: "i", F: "é-hù", G: "tsi", H: "é-tshih", I: "ai", J: "tsé", K: "khe",
  L: "é-lù", M: "é-mù", N: "é-nuh", O: "óo", P: "phi", Q: "khiu", R: "á-lù", S: "é-sù", T: "thi", U: "iu",
  V: "bui", W: "tá-bu-liu", X: "ik-sù", Y: "uai", Z: "lé-tó",
};
const SOURCED_LETTERS = new Set("APTOK");
const NAME_MEASURES = new Set("樓號段巷弄鄰線");
const MEASURE_READ = { "弄": "lōng" };
const MONTH_COMPOUND = new Set("中初底尾天冬半節份");
const CODE_BEFORE = ["車號", "電話", "手機", "號碼", "分機", "帳號", "密碼", "班機", "車牌"];
const FW_FROM = Array.from("０１２３４５６７８９％＄：／．，－（）");
const FW_TO = Array.from("0123456789%$:/.,-()");
const FW = new Map(FW_FROM.map((c, i) => [c, FW_TO[i]]));

function pick(arr, i) {
  if (i < 0 || i >= arr.length || !Number.isInteger(i)) throw new PyError("IndexError", "list index out of range");
  return arr[i];
}
const join = (...parts) => parts.filter((p) => p).join(" ");
const floorDiv = (a, b) => Math.floor(a / b);

export function digitString(ds, lit = true) {
  const t = lit ? LIT : EVERY;
  return Array.from(ds).filter(isDigit).map((c) => pick(t, pyInt(c))).join(" ");
}

function group(g, head, afterHigher) {
  const th = floorDiv(g, 1000), hu = floorDiv(g, 100) % 10, te = floorDiv(g, 10) % 10, on = g % 10;
  const words = [];
  let pendingZero = afterHigher && th === 0 && g > 0;
  let started = false;
  for (const [val, unit] of [[th, "tshing"], [hu, "pah"]]) {
    if (val) {
      if (pendingZero && started === false && afterHigher) { words.push("khòng"); pendingZero = false; }
      const coef = val === 1 ? "tsi̍t" : val === 2 ? "nn̄g" : pick(EVERY, val);
      words.push(coef + "-" + unit);
      started = true;
    } else if (started) pendingZero = true;
  }
  if (te) {
    if (pendingZero) { words.push("khòng"); pendingZero = false; }
    let w;
    if (te === 1) w = !started && head ? "tsa̍p" : "it-tsa̍p";
    else w = EVERY[te] + "-tsa̍p";
    if (on) w += "-" + EVERY[on];
    words.push(w);
  } else if (on) {
    if (started || pendingZero || afterHigher) { words.push("khòng"); words.push(EVERY[on]); }
    else words.push(EVERY[on]);
  }
  return words;
}

export function cardinal(n, mode = "count") {
  if (n === 0) return "khòng";
  if (n === 1) return mode === "count" ? "tsi̍t" : "it";
  if (n === 2) return mode === "count" ? "nn̄g" : "jī";
  let parts = [];
  const yi = floorDiv(n, 1e8), wan = floorDiv(n, 1e4) % 1e4, rest = n % 1e4;
  let higher = false;
  for (const [val, unit] of [[yi, "ik"], [wan, "bān"]]) {
    if (val) {
      if (higher && val < 1000) parts.push("khòng");
      const ws = val > 2 || higher ? group(val, !higher, false) : [val === 1 ? "tsi̍t" : "nn̄g"];
      ws[ws.length - 1] = ws[ws.length - 1] + "-" + unit;
      parts = parts.concat(ws);
      higher = true;
    }
  }
  if (rest) parts = parts.concat(group(rest, !higher, higher));
  return parts.join(" ");
}

function decimal(intPart, frac, lit = false) {
  if (lit) return join(digitString(intPart), "tiám", digitString(frac));
  return join(intPart ? cardinal(pyInt(intPart), "bare") : "khòng", "tiám", digitString(frac, false));
}

function spell(letters) {
  const out = [], flags = new Set();
  for (const ch of letters) {
    out.push(LETTERS[ch]);
    if (!SOURCED_LETTERS.has(ch)) flags.add("u");
  }
  return [out.join(" "), flags];
}

const num = (s) => pyInt(s.replaceAll(",", ""));
const D = "\\p{Nd}";
const P = (src) => new RegExp(src.replaceAll("\\d", D), "uy");
const PATTERNS = [
  ["phone", P(String.raw`\(0\d{1,3}\)\s?\d{3,4}[-\s]?\d{3,4}|0\d{1,3}-\d{3,4}-\d{3,4}|0\d{2,3}[ -]\d{3}[ -]\d{3}|0\d{9}(?!\d)`)],
  ["ymd", P(String.raw`(\d{4})/(\d{1,2})/(\d{1,2})(?![\d/])`)],
  ["freq", P(String.raw`(?<=FM|AM)\s?(\d{2,3})\.(\d)(?!\d)|(?<=FM |AM )(\d{2,3})\.(\d)(?!\d)`)],
  ["md", P(String.raw`(\d{1,2})/(\d{1,2})(?![\d/])`)],
  ["clock", P(String.raw`(\d{1,2}):(\d{2})(?![\d:])`)],
  ["year4", P(String.raw`(\d{4})年`)],
  ["month", P(String.raw`(\d{1,2})月(?:(\d{1,2})([號日])?)?`)],
  ["hms", P(String.raw`(\d{1,2})點(?:(半)|(\d{1,2})分(?!鐘)|(\d{1,2})(?![\d分]))?(?!鐘)`)],
  ["pct", P(String.raw`(\d[\d,]*)(?:\.(\d+))?%`)],
  ["money", P(String.raw`(NT\$|US\$|\$)(\d[\d,]*)|(\d[\d,]*)元`)],
  ["dec", P(String.raw`(\d+)\.(\d+)`)],
  ["ord", P(String.raw`第(\d[\d,]*)`)],
  ["num", P(String.raw`\d{1,3}(?:,\d{3})+(?!\d)|\d+`)],
];
const ACRO = /[A-Z]{2,}|[A-Z](?=[0-9㐀-鿿])|(?<=[0-9])[A-Z]/uy;
const CAPS_WORD = /[A-Za-z]+/uy;
const LATIN_LETTER = /^[A-Za-zÀ-ɏḀ-ỿ̀-ͯ]/u;

const validDay = (m, d) => 1 <= m && m <= 12 && 1 <= d && d <= 31;
const isUpperAZ = (c) => c >= "A" && c <= "Z" && c.length === 1;

export function isHan(c) {
  const o = c.codePointAt(0);
  return (0x3400 <= o && o <= 0x9fff) || (0x20000 <= o && o <= 0x3134f) || (0xf900 <= o && o <= 0xfaff);
}

function monthWord(mo, light) {
  const w = mo === 10 ? "tsa̍p" : mo > 10 ? "tsa̍p-" + EVERY[mo - 10] : pick(EVERY, mo);
  return w + (light ? "--gue̍h" : "-gue̍h");
}

function minutes(mi, half = true) {
  if (mi === 0) return "";
  if (mi === 30 && half) return "puànn";
  if (mi < 10) return "khòng " + EVERY[mi];
  return cardinal(mi, "bare");
}

/** -> [reading, end, flags] or null. g: groups (undefined = did not take part). */
function read(kind, hit, t, start) {
  const g = hit.m.slice(1);
  const end = hit.end;
  const nxt = t.at(end);
  const flags = new Set();
  const has = (x) => x !== undefined;
  if (kind === "phone") return [digitString(hit.m[0]), end, flags];
  if (kind === "ymd") {
    const [y, mo, d] = g;
    if (!validDay(pyInt(mo), pyInt(d))) return null;
    return [join(digitString(y), "nî", monthWord(pyInt(mo), false), cardinal(pyInt(d), "name")), end, new Set(["u"])];
  }
  if (kind === "freq") {
    const [a, b] = has(g[0]) ? [g[0], g[1]] : [g[2], g[3]];
    return [decimal(a, b, true), end, flags];
  }
  if (kind === "md") {
    const mo = pyInt(g[0]), d = pyInt(g[1]);
    if (!validDay(mo, d) || (start > 0 && isDigit(t.at(start - 1)))) return null;
    if (d <= 2) flags.add("u");
    return [join(monthWord(mo, false), cardinal(d, "name")), end, flags];
  }
  if (kind === "clock") {
    const h = pyInt(g[0]), mi = pyInt(g[1]);
    if (h > 24 || mi > 59) return null;
    if (h > 12) flags.add("u");
    return [join(h ? cardinal(h, "count") : "khòng", "tiám", minutes(mi)), end, flags];
  }
  if (kind === "year4") {
    const y = g[0];
    if (y.includes("8") || y.includes("5") || y.endsWith("000")) flags.add("u");
    return [join(digitString(y), "nî"), end, flags];
  }
  if (kind === "month") {
    const mo = pyInt(g[0]);
    if (!(1 <= mo && mo <= 12)) return null;
    if (has(g[1])) {
      const d = pyInt(g[1]);
      if (!(1 <= d && d <= 31)) return null;
      if (d <= 2 || g[2] === "日") flags.add("u");
      const day = cardinal(d, "name") + (g[2] === "號" ? " hō" : g[2] === "日" ? " ji̍t" : "");
      return [join(monthWord(mo, false), day), end, flags];
    }
    const light = !(MONTH_COMPOUND.has(nxt) || isDigit(nxt));
    return [monthWord(mo, light), end, flags];
  }
  if (kind === "hms") {
    const h = pyInt(g[0]);
    if (h > 24) return null;
    if (h > 12) flags.add("u");
    const hour = h ? cardinal(h, "count") : "khòng";
    if (g[1]) return [join(hour, "tiám", "puànn"), end, flags];
    if (has(g[2])) return [join(hour, "tiám", minutes(pyInt(g[2]), false), "hun"), end, flags];
    if (has(g[3])) {
      const mi = pyInt(g[3]);
      if (mi > 59) return null;
      return [join(hour, "tiám", minutes(mi)), end, flags];
    }
    return [join(hour, "tiám"), end, flags];
  }
  if (kind === "pct") {
    if (g[1]) {
      flags.add("u");
      return [join(decimal(g[0].replaceAll(",", ""), g[1]), "pha"), end, flags];
    }
    const n = num(g[0]);
    if (n === 1) flags.add("u");
    return [join(cardinal(n, "count"), "pha"), end, flags];
  }
  if (kind === "money") {
    flags.add("u");
    if (g[1]) return [join(cardinal(num(g[1]), "count"), "khoo", g[0] === "US$" ? "bí-kim" : ""), end, flags];
    return [join(cardinal(num(g[2]), "count"), "khoo"), end, flags];
  }
  if (kind === "dec") {
    if (g[0] === "0" || g[0] === "1") flags.add("u");
    return [decimal(g[0], g[1]), end, flags];
  }
  if (kind === "ord") return [join("tē", cardinal(num(g[0]), "name")), end, flags];
  if (kind === "num") {
    const s = hit.m[0];
    const prev = t.slice(Math.max(0, start - 3), start);
    if (start > 0 && isUpperAZ(t.at(start - 1))) return [digitString(s), end, flags];
    if (CODE_BEFORE.some((w) => prev.endsWith(w)) || t.slice(end, end + 2) === "班機") return [digitString(s), end, flags];
    if (isUpperAZ(nxt)) return [digitString(s, false), end, flags];
    const n = num(s);
    if (s.startsWith("0") && s.length > 1) return [digitString(s), end, flags];
    if (nxt in MEASURE_READ) return [join(cardinal(n, "name"), MEASURE_READ[nxt]), end + 1, flags];
    let mode;
    if (nxt && isHan(nxt)) mode = NAME_MEASURES.has(nxt) ? "name" : "count";
    else {
      mode = "bare";
      if (n <= 2) flags.add("u");
    }
    return [cardinal(n, mode), end, flags];
  }
  return null;
}

export function needs(text) {
  for (const c of text) {
    if (isDigit(c) || isUpperAZ(c) || "０１２３４５６７８９".includes(c)) return true;
  }
  return false;
}

/** text (NFC) -> [newText, spans]; spans: [newStart, newEnd, origStart, origEnd, kind, flags[]] in code points. */
export function rewrite(text) {
  if (!needs(text)) return [text, []];
  const orig = new CPS(text);
  const t = new CPS(orig.cs.map((c) => FW.get(c) ?? c).join(""));
  const out = [], spans = [];
  let k = 0, pos = 0, plainStart = 0;
  while (k < t.n) {
    const c = t.cs[k];
    let hit = null;
    if (isDigit(c) || c === "(" || c === "$" || (c === "N" && t.slice(k, k + 3) === "NT$") ||
        (c === "U" && t.slice(k, k + 3) === "US$") || (c === "第" && k + 1 < t.n && isDigit(t.cs[k + 1]))) {
      for (const [kind, pat] of PATTERNS) {
        const m = t.matchAt(pat, k);
        if (m && m.end > k) {
          const r = read(kind, m, t, k);
          if (r !== null) { hit = [kind, ...r]; break; }
        }
      }
    }
    if (hit === null && isUpperAZ(c)) {
      const word = t.matchAt(CAPS_WORD, k).m[0];
      const boundary = k === 0 || !LATIN_LETTER.test(t.cs[k - 1]);
      if (boundary && word === word.toUpperCase() && /[A-Z]/.test(word)) {
        const m = t.matchAt(ACRO, k);
        if (m) {
          const [reading, fl] = spell(m.m[0]);
          hit = ["letters", reading, m.end, fl];
        }
      }
    }
    if (hit === null) { k += 1; continue; }
    let [kind, reading, end, fl] = hit;
    reading = NFC(reading);
    out.push(orig.slice(plainStart, k)); pos += k - plainStart;
    const rlen = Array.from(reading).length;
    spans.push([pos + 1, pos + 1 + rlen, k, end, kind, [...fl].sort()]);
    out.push(" " + reading + " "); pos += rlen + 2;
    k = end;
    plainStart = k;
  }
  if (!spans.length) return [text, []];
  out.push(orig.slice(plainStart));
  return [out.join(""), spans];
}
