// Port of taigi_tts_lib/tailo.py (the parts the front end and tokens use).
import { INITIALS, RIME, RIME_BEFORE_PTK, DIA_TONE } from "./tables.js";
import { NFD, isCombining, pySplit, PyError } from "./util.js";

const RIME_SET = new Set(RIME);
const RIME_PTK_SET = new Set(RIME_BEFORE_PTK);
const DIA = new Map(Object.entries(DIA_TONE).map(([k, v]) => [k, v]));

export class TailoError extends PyError {
  constructor(msg) { super("TailoError", msg); }
}

export function splitFinal(fin) {
  if (fin.length > 1 && fin.endsWith("h")) return [fin.slice(0, -1), "h"];
  if (fin.length > 1 && "ptk".includes(fin[fin.length - 1]) && !fin.endsWith("ng")) return [fin.slice(0, -1), fin[fin.length - 1]];
  return [fin, ""];
}

export function finalOk(fin) {
  const [rest, stop] = splitFinal(fin);
  if (stop === "p" || stop === "t" || stop === "k") return RIME_PTK_SET.has(rest);
  return RIME_SET.has(rest);
}

export function parseBase(base) {
  for (const ini of INITIALS) {
    if (base.startsWith(ini)) {
      const fin = base.slice(ini.length);
      if (fin && finalOk(fin)) return [ini, fin];
    }
  }
  throw new TailoError(`not a Tâi-lô syllable: ${base}`);
}

export function normalizeText(s) {
  s = NFD(s);
  return s.replaceAll("ⁿ", "nn").replaceAll("o͘", "oo").replaceAll("͘", "");
}

function pojBaseToTl(base) {
  let b = base.replaceAll("chh", "tsh").replaceAll("ch", "ts");
  b = b.replaceAll("oa", "ua").replaceAll("oe", "ue");
  b = b.replace(/eng$/, "ing");
  b = b.replace(/ek$/, "ik");
  return b;
}

const NUM_RE = /^([a-z̀-ͯ]+)([0-9])$/;

function _toNumeric(syl, light, poj) {
  let s = normalizeText(syl).toLowerCase();
  let tone = null;
  const m = NUM_RE.exec(s);
  if (m) { s = m[1]; tone = Number(m[2]); }
  const chars = Array.from(s);
  const marks = chars.filter(isCombining);
  let base = chars.filter((c) => !isCombining(c)).join("");
  if (!/^[a-z]+$/.test(base || "-")) throw new TailoError(`not a Tâi-lô syllable: ${syl}`);
  if (poj) base = pojBaseToTl(base);
  const [, fin] = parseBase(base);
  if (tone === null) {
    const tones = marks.filter((c) => DIA.has(c)).map((c) => DIA.get(c));
    if (tones.length > 1) throw new TailoError(`two tone marks: ${syl}`);
    if (tones.length) tone = tones[0];
    else tone = splitFinal(fin)[1] ? 4 : 1;
  }
  if (light) tone = 0;
  return base + String(tone);
}

export function toNumeric(syl, light = false, allowPoj = false) {
  try {
    return _toNumeric(syl, light, false);
  } catch (e) {
    if (!allowPoj || !(e instanceof TailoError)) throw e;
    return _toNumeric(syl, light, true);
  }
}

export function splitNumeric(r) {
  if (!r || !/[0-9]/.test(r[r.length - 1])) throw new TailoError(`no tone digit: ${r}`);
  const [ini, fin] = parseBase(r.slice(0, -1));
  return [ini, fin, Number(r[r.length - 1])];
}

export const toneless = (r) => (r && /[0-9]/.test(r[r.length - 1]) ? r.slice(0, -1) : r);

const PUNCT_RE = /[.,!?;:。，、！？；：「」『』()（）"“”‘’…—~～\[\]【】《》〈〉・·*]+/gu;

export function syllablesOf(text, allowPoj = false) {
  const out = [];
  let t = normalizeText(text);
  t = t.replace(PUNCT_RE, " ");
  for (const word of pySplit(t)) {
    let light = false;
    for (const p of word.split(/(--|-)/)) {
      if (p === "--") light = true;
      else if (p === "-" || p === "") continue;
      else out.push(toNumeric(p, light, allowPoj));
    }
  }
  return out;
}
