// Input check: what in a text will not be spoken, or may be read wrong. Built on the same front end as synthesis.
//
// Issue types (level):
//   unknown_char  (error)    a Han character the lexicon does not know: skipped, not spoken
//   dropped_latin (error)    Latin letters that are not Tâi-lô (an English word): skipped, not spoken
//   unread_digits (error)    digits the number reader did not read: skipped
//   invalid_tailo (error)    the sentence's reading could not be turned into model tokens: the sentence is skipped
//   foreign_char  (error)    a letter or digit of another script (kana, hangul, Cyrillic, ＡＢＣ …): skipped, not spoken
//   ignored_char  (warning)  a symbol or emoji (＋ ★ 😀 …): skipped
//   mandarin      (warning)  a Mandarin word or character (不 在 他 什麼 明天 …): spoken, but in Taigi sounds wrong
//   no_speech     (warning)  a sentence with nothing to say (only punctuation)
//   ambiguous     (info)     a character with several readings the front end could not decide; it took the first
// index / length are UTF-16 offsets into text.normalize("NFC") (the same as the input for ordinary text).
import { rewrite } from "./normalize.js";
import { decideLine } from "./ctx.js";
import { units as feUnits, isHanlike } from "./frontend.js";
import { fedLine } from "./segmenter.js";
import { encode } from "./tokens.js";
import { syllablesOf, TailoError } from "./tailo.js";
import { MANDARIN_CHARS, MANDARIN_WORDS } from "./mandarin.js";
import { CPS, NFC, isPunctCat, isSpace, cpLen } from "./util.js";

const LEVEL = { unknown_char: "error", dropped_latin: "error", unread_digits: "error", invalid_tailo: "error",
  foreign_char: "error", ignored_char: "warning", mandarin: "warning", no_speech: "warning", ambiguous: "info" };
const MESSAGE = {
  unknown_char: (i) => `「${i.text}」不在詞典裡，不會唸出來`,
  dropped_latin: (i) => `「${i.text}」不是台語羅馬字（Tâi-lô），會被略過`,
  unread_digits: (i) => `數字「${i.text}」無法讀出，會被略過`,
  invalid_tailo: (i) => `這句的讀音無法轉成模型輸入，整句會被略過（${i.detail}）`,
  foreign_char: (i) => `「${i.text}」是其他語言的文字，不會唸出來`,
  ignored_char: (i) => `「${i.text}」是符號或表情，會被略過`,
  mandarin: (i) => `「${i.text}」是華語用字，台語通常寫「${i.suggestion}」`,
  no_speech: () => "這句沒有可以唸的內容",
  ambiguous: (i) => `「${i.text}」有幾種讀音（${i.alternatives.join("、")}），自動選了 ${i.reading}`,
};
const EXTRA_P = new Set("…—～~");
const LATIN = "A-Za-zÀ-ɏ\\u0300-\\u036fḀ-ỿⁿ\\u0358";
const LATIN_RUN = new RegExp(`[${LATIN}]+(?:-+[${LATIN}]+)*`, "uy");
const WORDS_LONGEST = Object.keys(MANDARIN_WORDS).sort((a, b) => cpLen(b) - cpLen(a));

/** offset in the rewritten text -> [start, end) in the sentence (a number reading maps to its digits) */
function back(spans, i) {
  let shift = 0;
  for (const sp of spans) {
    const [ns, ne, os, oe] = sp;
    if (i < ns - 1) break;
    if (i <= ne) return [os, oe];
    shift = oe - (ne + 1);
  }
  return [i + shift, i + shift + 1];
}

/** one sentence -> {line, issues} with offsets in code points of the NFC sentence */
export function checkSentence(lex, grouper, reader, sentence, accent = "moe") {
  const t = NFC(sentence);
  const [t2s, spans] = rewrite(t);
  const t2 = new CPS(t2s);
  const [units, segs] = decideLine(lex, t2s, reader, accent);
  const issues = [];
  const add = (type, a, b, extra = {}) => {
    const [s0] = back(spans, a), [, s1] = back(spans, b - 1);
    issues.push({ type, start: s0, end: Math.max(s1, s0 + 1), text: new CPS(t).slice(s0, Math.max(s1, s0 + 1)), ...extra });
  };
  // what the reader covers: units, and the number/acronym readings
  const covered = new Uint8Array(t2.n);
  for (const u of feUnits(t2s)) covered.fill(1, u[1], u[1] + u[2]);
  for (const sp of spans) covered.fill(1, Math.max(0, sp[0] - 1), Math.min(t2.n, sp[1] + 1));
  // unknown characters, unread digits, ambiguous words
  for (const s of segs) {
    const offs = s.units.map((k) => units[k].off);
    if (s.rd11 === null) {
      for (const k of s.units) add("unknown_char", units[k].off, units[k].off + 1);
      continue;
    }
    if (s.amb && !s.resolvedA) {
      const pred = s.units.map((k) => units[k].pred).join(" ");
      if (pred === s.rd11.join(" ")) {
        add("ambiguous", offs[0], offs[offs.length - 1] + 1, { reading: pred, alternatives: s.cands.map((c) => c.join(" ")) });
      }
    }
  }
  for (const u of units) if (u.kind === "D" && u.pred === null) add("unread_digits", u.off, u.off + u.n);
  // Mandarin words: longest first, not inside a longer lexicon word (不要 in 不要緊 is Taigi)
  const segStart = new Set(), segEnd = new Set();
  for (const s of segs) {
    segStart.add(units[s.units[0]].off);
    segEnd.add(units[s.units[s.units.length - 1]].off + 1);
  }
  const taken = new Uint8Array(t2.n);
  for (const w of WORDS_LONGEST) {
    const n = cpLen(w);
    for (let a = 0; a + n <= t2.n; a++) {
      if (t2.slice(a, a + n) !== w || taken.subarray(a, a + n).some((x) => x)) continue;
      // only where the word lines up with the segmentation: 不要緊 = 不 | 要緊 has no word 不要
      if (!segStart.has(a) || !segEnd.has(a + n)) continue;
      taken.fill(1, a, a + n);
      add("mandarin", a, a + n, { suggestion: MANDARIN_WORDS[w] });
    }
  }
  for (const s of segs) {
    const a = units[s.units[0]].off;
    if (s.units.length === 1 && Object.hasOwn(MANDARIN_CHARS, s.word) && !taken[a]) {
      add("mandarin", a, a + 1, { suggestion: MANDARIN_CHARS[s.word] });
    }
  }
  // what nobody reads: English words, symbols, other scripts
  for (let k = 0; k < t2.n;) {
    const c = t2.cs[k];
    if (covered[k] || isSpace(c) || isPunctCat(c) || EXTRA_P.has(c) || isHanlike(c)) { k++; continue; }
    const m = t2.matchAt(LATIN_RUN, k);
    if (m) {
      let ok = true;
      try { syllablesOf(m.m[0], true); } catch (e) { if (e instanceof TailoError) ok = false; else throw e; }
      if (!ok) add("dropped_latin", k, m.end);
      k = m.end;
      continue;
    }
    // a run of other-script letters is one issue; a symbol run only while it repeats
    const foreign = (x) => /[\p{L}\p{N}\p{M}]/u.test(x) && !isHanlike(x);
    const f = foreign(c);
    let j = k + 1;
    while (j < t2.n && !covered[j] && (f ? foreign(t2.cs[j]) && !t2.matchAt(LATIN_RUN, j) : t2.cs[j] === c)) j++;
    add(f ? "foreign_char" : "ignored_char", k, j);
    k = j;
  }
  // the line the model gets, and whether it makes tokens
  const { line } = fedLine(lex, grouper, reader, t, accent);
  if (!line.trim()) {
    const onlyPunct = Array.from(t).every((c) => isSpace(c) || isPunctCat(c) || EXTRA_P.has(c));
    if (!onlyPunct && !issues.some((i) => LEVEL[i.type] === "error")) issues.push({ type: "no_speech", start: 0, end: cpLen(t), text: t });
  } else {
    try { encode(line); } catch (e) {
      issues.push({ type: "invalid_tailo", start: 0, end: cpLen(t), text: t, detail: e.message });
    }
  }
  // one note per place: a Mandarin warning makes the ambiguity note on the same characters redundant
  const mand = issues.filter((i) => i.type === "mandarin");
  const kept = issues.filter((i) => i.type !== "ambiguous" || !mand.some((m) => m.start <= i.start && i.end <= m.end));
  kept.sort((a, b) => a.start - b.start || a.end - b.end);
  return { line, issues: kept };
}

/** the whole text -> {ok, text, sentences, issues, counts} with UTF-16 offsets into text.normalize("NFC") */
export function checkText(fe, text, accent = "moe") {
  const T = NFC(text);
  const sentences = [], issues = [];
  const counts = { error: 0, warning: 0, info: 0 };
  let cursor = 0;
  for (const s of fe.sentences(T)) {
    const at = T.indexOf(s, cursor);
    const base = at >= 0 ? at : cursor;
    cursor = base + s.length;
    const r = checkSentence(fe.lex, fe.grouper, fe.reader, s, accent);
    const cps = new CPS(s);
    const si = sentences.length;
    sentences.push({ text: s, line: r.line, index: base });
    for (const i of r.issues) {
      const level = LEVEL[i.type];
      const { start, end, ...rest } = i;
      const index = base + cps.u16[Math.min(start, cps.n)], stop = base + cps.u16[Math.min(end, cps.n)];
      const out = { ...rest, level, index, length: stop - index, sentence: si };
      out.message = MESSAGE[i.type](out);
      issues.push(out);
      counts[level]++;
    }
  }
  return { ok: counts.error === 0, text: T, sentences, issues, counts };
}
