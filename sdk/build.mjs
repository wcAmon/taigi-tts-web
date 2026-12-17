// node build.mjs: bundle the SDK and lay out dist/ (served at /taigi-tts/).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
const ORT = path.join(import.meta.dirname, "node_modules", "onnxruntime-web", "dist");
const cp = (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); };

await build({ entryPoints: { "taigi-tts": "src/index.js", "taigi-tts-worker": "src/worker.js", "taigi-text": "src/taigi-text.js" }, bundle: true,
  format: "esm", target: "es2022", define: { __BUILD__: JSON.stringify(Date.now().toString(36)) }, minify: true, sourcemap: true, outdir: DIST, legalComments: "eof" });

cp(path.join(import.meta.dirname, "demo", "index.html"), path.join(DIST, "index.html"));
for (const f of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm",
  "ort.webgpu.min.mjs", "ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"]) {
  cp(path.join(ORT, f), path.join(DIST, "ort", f));
}
fs.writeFileSync(path.join(DIST, "ort", "NOTICE.txt"), "onnxruntime-web " +
  JSON.parse(fs.readFileSync(path.join(ORT, "..", "package.json"), "utf8")).version +
  ", Copyright (c) Microsoft Corporation, MIT License. https://github.com/microsoft/onnxruntime\n");

// inputs: assets/ (node fetch-assets.mjs downloads it; or export/ makes it from upstream, see README)
const A = path.join(ROOT, "assets");
const need = ["models/acoustic.json", "frontend/kautian.ods", "frontend/base.json", "frontend/ctx.json", "frontend/seg.json",
  ...["fp16", "fp32"].flatMap((p) => ["encoder_c2.onnx", "flow_c2.onnx", "vocos.onnx"].map((f) => `models/${p}/${f}`))];
const missing = need.filter((f) => !fs.existsSync(path.join(A, f)));
if (missing.length) { console.error("missing in assets/ (run: node fetch-assets.mjs):\n  " + missing.join("\n  ")); process.exit(1); }
for (const f of need) cp(path.join(A, f), path.join(DIST, f));
for (const f of fs.readdirSync(path.join(A, "licences"))) cp(path.join(A, "licences", f), path.join(DIST, "licences", f));
// kautian.ods is the MOE dictionary spreadsheet byte for byte as upstream ships it (CC BY-ND 3.0 TW): the browser builds
// the lexicon from it; nothing derived from it is shipped (export/dump_frontend.py writes only base.json, the non-MOE sources)
const ODS = path.join(A, "frontend", "kautian.ods");
for (const stale of ["lexicon.json", "lexicon.json.br"]) fs.rmSync(path.join(DIST, "frontend", stale), { force: true });
fs.writeFileSync(path.join(DIST, "frontend", "SOURCES.md"), `# Front-end data

- kautian.ods: 中華民國教育部《臺灣台語常用詞辭典》 (https://sutian.moe.edu.tw/), CC BY-ND 3.0 TW. Unmodified
  (sha256 ${crypto.createHash("sha256").update(fs.readFileSync(ODS)).digest("hex")}), as shipped by Guā-hâng TTS. The SDK
  reads it in the browser and builds its lexicon there; no file derived from it is distributed.
- base.json: the lexicon's other sources, aligned: 台華線頂對照典 (CC BY-SA 4.0) and iTaigi (CC0), as compiled by
  ChhoeTaigi; the Common Voice nan-tw sentence list (CC0); Guā-hâng's G3b rows (CC BY-SA 4.0). CC BY-SA 4.0.
- ctx.json, seg.json: Guā-hâng TTS's context reader and word grouper (CC BY-SA 4.0; fit partly on Suí-siann's
  transcripts, which are licensed for speech-synthesis use).
`);

// manifest (raw sizes for progress; a version that changes with the content, for the browser cache) + brotli
const files = {};
const hash = crypto.createHash("sha256");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(DIST).sort()) {
  const rel = path.relative(DIST, f);
  if (rel.endsWith(".br") && !fs.existsSync(f.slice(0, -3))) { fs.unlinkSync(f); continue; }   // its file is gone
  if (rel.endsWith(".br") || rel === "manifest.json") continue;
  const st = fs.statSync(f);
  files[rel] = st.size;
  hash.update(rel + ":" + crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"));
  if (/\.(json|js|mjs|wasm|html|onnx|md|map)$/.test(rel) || rel.endsWith("LICENSE")) {
    const br = f + ".br";
    if (!fs.existsSync(br) || fs.statSync(br).mtimeMs < st.mtimeMs) {
      const out = zlib.brotliCompressSync(fs.readFileSync(f), { params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: rel.endsWith(".onnx") || rel.endsWith(".wasm") ? 9 : 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: st.size } });
      if (out.length < st.size * 0.9) fs.writeFileSync(br, out); else if (fs.existsSync(br)) fs.unlinkSync(br);
    }
  }
}
const version = hash.digest("hex").slice(0, 12);
fs.writeFileSync(path.join(DIST, "manifest.json"), JSON.stringify({ version, files }, null, 1));
const sum = (re) => Object.entries(files).filter(([k]) => re.test(k)).reduce((a, [, v]) => a + v, 0);
const brSize = (re) => Object.keys(files).filter((k) => re.test(k)).reduce((a, k) =>
  a + (fs.existsSync(path.join(DIST, k + ".br")) ? fs.statSync(path.join(DIST, k + ".br")).size : files[k]), 0);
console.log("version", version);
for (const [name, re] of [["fp16 models", /^models\/fp16\//], ["fp32 models", /^models\/fp32\//],
  ["frontend", /^frontend\//], ["ort wasm", /^ort\/ort-wasm-simd-threaded\.(mjs|wasm)$/], ["sdk js", /^taigi-(tts|text).*\.js$/]])
  console.log(name.padEnd(12), (sum(re) / 1e6).toFixed(1), "MB raw,", (brSize(re) / 1e6).toFixed(1), "MB brotli");
