// Test helper: the lexicon as a browser builds it (the unmodified kautian.ods + dist/frontend/base.json).
import fs from "node:fs";
import { buildLexicon } from "../src/build-lexicon.js";
const U = (p) => new URL(p, import.meta.url).pathname;
export const builtLexicon = async () => buildLexicon(new Uint8Array(fs.readFileSync(U("../../dist/frontend/kautian.ods"))),
  JSON.parse(fs.readFileSync(U("../../dist/frontend/base.json"), "utf8")));
