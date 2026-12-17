// node test/parity_frontend.mjs: compare the JS front end with Python's answers (export/parity/corpus.jsonl).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TextFrontEnd } from "../src/text.js";
import { builtLexicon } from "./lexicon.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "..", "dist", "frontend");
const load = (f) => JSON.parse(fs.readFileSync(path.join(dist, f), "utf8"));
let t0 = Date.now();
const fe = new TextFrontEnd({ lexicon: await builtLexicon(), ctx: load("ctx.json"), seg: load("seg.json") });
console.log("build lexicon from kautian.ods + load", Date.now() - t0, "ms");
const corpusFile = process.argv[2] || path.join(here, "..", "..", "export", "parity", "corpus.jsonl");
const corpus = fs.readFileSync(corpusFile, "utf8")
  .trim().split("\n").map((l) => JSON.parse(l));
let ok = 0, bad = 0, shown = 0;
t0 = Date.now();
for (const rec of corpus) {
  let got = {};
  try {
    const { line, t2 } = fe.reading(rec.text);
    got = { line, t2 };
    if (line.trim()) got.tok = fe.tokens(line);
  } catch (e) {
    got = { err: e.pyType || e.constructor.name, msg: e.message };
  }
  const exp = { line: rec.line, t2: rec.t2, tok: rec.tok, err: rec.err };
  // upstream raises IndexError when a sentence has no syllables; the SDK returns an empty line and skips it
  const same = rec.err === "IndexError" ? got.line === "" : rec.err ? !!got.err : (got.line === exp.line && got.t2 === exp.t2 &&
    JSON.stringify(got.tok) === JSON.stringify(exp.tok));
  if (same) ok++;
  else {
    bad++;
    if (shown++ < 15) {
      console.log("TEXT", rec.text);
      if (got.line !== exp.line) console.log("  py ", exp.line ?? exp.err, "\n  js ", got.line ?? got.err + " " + got.msg);
      else if (got.t2 !== exp.t2) console.log("  t2 py", exp.t2, "\n  t2 js", got.t2);
      else console.log("  tokens differ");
    }
  }
}
console.log(`parity ${ok}/${ok + bad} (${(Date.now() - t0)} ms)`);
process.exit(bad ? 1 : 0);
