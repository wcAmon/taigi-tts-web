// Port of taigi_tts_lib/tokens.py encode() with sandhi.tokenize(), C2 view (the "learned" arm: fields 5-7 are 0).
import { PHONES } from "./tables.js";
import { toNumeric, splitNumeric, TailoError } from "./tailo.js";
import { NFC, pyStrip, pySplit, PyError } from "./util.js";

const PHONE_ID = new Map(PHONES.map((p, k) => [p, k]));
const PAUSES = { ",": 2, ".": 3, "?": 4, "!": 5 };
const PUNCT_CLASS = {
  ",": ",", ";": ",", ":": ",", "、": ",", "，": ",", "；": ",", "：": ",", "─": ",", "—": ",", "–": ",", "(": ",",
  ")": ",", "（": ",", "）": ",", "\"": ",", "“": ",", "”": ",", "「": ",", "」": ",", "『": ",", "』": ",", "‘": ",",
  "’": ",", "'": ",", "〈": ",", "〉": ",", "《": ",", "》": ",", ".": ".", "。": ".", "…": ".", "?": "?", "？": "?",
  "!": "!", "！": "!", "~": ",", "～": ",",
};
const esc = (c) => c.replace(/[\\^$.*+?()[\]{}|\/-]/g, "\\$&");
const PUNCT_SPLIT = new RegExp("([" + Object.keys(PUNCT_CLASS).map(esc).join("") + "]+)", "u");
const PUNCT_FULL = new RegExp("^[" + Object.keys(PUNCT_CLASS).map(esc).join("") + "]+$", "u");

export class Foreign extends PyError {
  constructor(msg) { super("Foreign", msg); }
}

/** sandhi.tokenize, the fields C2 uses: items of {punct: kind} | {ini, fin, wt, light, wpos} */
function tokenize(line) {
  const t = NFC(pyStrip(line)).replaceAll("ı", "i");
  const items = [];
  for (const chunk of t.split(PUNCT_SPLIT)) {
    if (!chunk) continue;
    if (PUNCT_FULL.test(chunk)) {
      const kinds = Array.from(chunk).map((c) => PUNCT_CLASS[c]);
      const kind = ["?", "!", "."].find((k) => kinds.includes(k)) || ",";
      items.push({ punct: kind });
      continue;
    }
    for (const w of pySplit(chunk)) {
      let light = false, wpos = 0;
      for (const p of w.split(/(--|-)/)) {
        if (p === "--") { light = true; continue; }
        if (p === "-" || p === "") continue;
        let num;
        try {
          num = toNumeric(p);
        } catch (e) {
          if (e instanceof TailoError) throw new Foreign(`${p} in ${w}`);
          throw e;
        }
        const [ini, fin, wt] = splitNumeric(num);
        items.push({ ini, fin, wt, light, wpos: wpos++ });
      }
    }
  }
  return items;
}

/** Tâi-lô line -> Int32Array [L*8] (C2 view) and L. */
export function encode(line) {
  const toks = [];
  for (const it of tokenize(line)) {
    if (it.punct) {
      const k = PAUSES[it.punct];
      if (toks.length && toks[toks.length - 1][1] === 2) {
        toks[toks.length - 1][0] = Math.max(toks[toks.length - 1][0], k);
        continue;
      }
      toks.push([k, 2, 0, 0, 0, 0, 0, 0]);
      continue;
    }
    const tail = [it.wt + 1, it.light ? 2 : 1, it.wpos === 0 ? 2 : 1, 0, 0, 0];
    if (it.ini) toks.push([PHONE_ID.get("I:" + it.ini), 3, ...tail]);
    const pf = PHONE_ID.get("F:" + it.fin);
    if (pf === undefined) throw new Foreign(`final ${it.fin} not in the table`);
    toks.push([pf, 4, ...tail]);
  }
  while (toks.length && toks[0][1] === 2) toks.shift();
  const out = [[1, 1, 0, 0, 0, 0, 0, 0]];
  for (const t of toks) { out.push(t); out.push([1, 1, 0, 0, 0, 0, 0, 0]); }
  return out;
}
