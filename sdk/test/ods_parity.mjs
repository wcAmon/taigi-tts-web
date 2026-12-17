// readOds vs upstream ods2tsv.py's TSV cache (upstream/cache/moe_tsv), sheet by sheet, row by row.
import fs from "node:fs";
import { readOds } from "../src/ods.js";
const ROOT = new URL("../../upstream/", import.meta.url).pathname;
const SHEETS = ["詞目", "又唸作", "俗唸作", "異用字", "名", "漢字羅馬字對應", "例句"];
if (!fs.existsSync(ROOT + "cache/moe_tsv/詞目.tsv")) { console.log("skipped: needs upstream/cache/moe_tsv (run export/dump_frontend.py)"); process.exit(0); }
const t0 = Date.now();
const got = await readOds(new Uint8Array(fs.readFileSync(ROOT + "data/moe_kautian/kautian.ods")), SHEETS);
console.log("read", Date.now() - t0, "ms");
let bad = 0;
for (const s of SHEETS) {
  const want = fs.readFileSync(`${ROOT}cache/moe_tsv/${s}.tsv`, "utf8").split("\n").filter((l, i, a) => i < a.length - 1);
  const mine = got[s].map((r) => r.join("\t"));
  let diff = 0;
  for (let i = 0; i < Math.max(want.length, mine.length); i++) if (want[i] !== mine[i]) { if (diff++ < 3) console.log(s, i, JSON.stringify(want[i]), "\n   ", JSON.stringify(mine[i])); }
  console.log(s, mine.length, "rows", diff ? `${diff} differ` : "identical");
  bad += diff;
}
process.exit(bad ? 1 : 0);
