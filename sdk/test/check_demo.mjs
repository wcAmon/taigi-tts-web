import fs from "node:fs";
import { TextFrontEnd } from "../src/text.js";
import { builtLexicon } from "./lexicon.mjs";
const L = (f) => JSON.parse(fs.readFileSync(new URL("../../dist/frontend/" + f, import.meta.url)));
const fe = new TextFrontEnd({ lexicon: await builtLexicon(), ctx: L("ctx.json"), seg: L("seg.json") });
for (const t of process.argv.slice(2)) {
  const r = fe.check(t);
  console.log(`\n${t}\n  ok=${r.ok} ${JSON.stringify(r.counts)}`);
  for (const s of r.sentences) console.log("  line:", s.line);
  for (const i of r.issues) console.log(`  [${i.level}] ${i.type} @${i.index}+${i.length} "${t.normalize("NFC").slice(i.index, i.index + i.length)}" ${i.message}`);
}
