// buildLexicon(kautian.ods, base.json) vs Python's lexicon (export/ref/lexicon.json, local only): byte for byte.
// Also writes test/out/lexicon.built.json for the other tests.
import fs from "node:fs";
import { buildLexicon } from "../src/build-lexicon.js";
const U = (p) => new URL(p, import.meta.url).pathname;
if (!fs.existsSync(U("../../export/ref/lexicon.json"))) { console.log("skipped: needs export/ref/lexicon.json (run export/dump_frontend.py)"); process.exit(0); }
const t0 = Date.now();
const lex = await buildLexicon(new Uint8Array(fs.readFileSync(U("../../dist/frontend/kautian.ods"))),
  JSON.parse(fs.readFileSync(U("../../dist/frontend/base.json"), "utf8")));
const ms = Date.now() - t0;
const mine = JSON.stringify(lex), ref = fs.readFileSync(U("../../export/ref/lexicon.json"), "utf8");
fs.mkdirSync(U("out/"), { recursive: true });
fs.writeFileSync(U("out/lexicon.built.json"), mine);
console.log("built in", ms, "ms;", Object.keys(lex.words).length, "words,", Object.keys(lex.single).length, "single");
if (mine === ref) { console.log("identical to Python's lexicon"); process.exit(0); }
const R = JSON.parse(ref);
let n = 0;
for (const part of ["words", "single"]) {
  const a = Object.keys(R[part]), b = Object.keys(lex[part]);
  if (a.join("\n") !== b.join("\n")) {
    console.log(part, "key order/set differs:", a.length, b.length);
    const sa = new Set(a), sb = new Set(b);
    console.log("  only python:", a.filter((k) => !sb.has(k)).slice(0, 10), "only js:", b.filter((k) => !sa.has(k)).slice(0, 10));
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { console.log("  first order diff at", i, a[i], b[i]); break; }
  }
  for (const k of a) if (JSON.stringify(R[part][k]) !== JSON.stringify(lex[part][k])) { if (n++ < 8) console.log(part, k, JSON.stringify(R[part][k]), JSON.stringify(lex[part][k])); }
}
console.log(n, "entries differ");
process.exit(1);
