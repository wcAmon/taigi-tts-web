// node test/parity_synth.mjs [models dir]: JS synth (onnxruntime-node) vs torch with the same noise.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { Synthesizer, toWav } from "../src/synth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const models = process.argv[2] || path.join(here, "..", "..", "assets", "models", "fp32");
const ref = path.join(here, "..", "..", "export", "parity", "synth");
const meta = JSON.parse(fs.readFileSync(path.join(here, "..", "..", "assets", "models", "acoustic.json"), "utf8"));
const opt = { executionProviders: ["cpu"], intraOpNumThreads: 1 };
const s = {
  encoder: await ort.InferenceSession.create(path.join(models, "encoder_c2.onnx"), opt),
  flow: await ort.InferenceSession.create(path.join(models, "flow_c2.onnx"), opt),
  vocos: await ort.InferenceSession.create(path.join(models, "vocos.onnx"), opt),
};
const syn = new Synthesizer(ort, s, meta);
const f32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const snr = (ref, got) => {
  let a = 0, e = 0;
  for (let i = 0; i < ref.length; i++) { a += ref[i] ** 2; e += (ref[i] - got[i]) ** 2; }
  return 10 * Math.log10(a / e);
};
fs.mkdirSync(path.join(here, "out"), { recursive: true });
for (let i = 0; i < 3; i++) {
  const j = JSON.parse(fs.readFileSync(path.join(ref, `${i}.json`), "utf8"));
  const t0 = performance.now();
  const { mel, frames, T } = await syn.mel(j.tokens, { noise: f32(path.join(ref, `${i}.noise.f32`)) });
  const t1 = performance.now();
  const wav = await syn.vocode(mel, frames);
  const t2 = performance.now();
  const rmel = f32(path.join(ref, `${i}.mel.f32`)), rwav = f32(path.join(ref, `${i}.wav.f32`));
  let md = 0;
  for (let k = 0; k < rmel.length; k++) md = Math.max(md, Math.abs(rmel[k] - mel[k]));
  console.log(`${j.text}  T ${T}/${j.T} frames ${frames}/${j.frames}  mel maxdiff ${md.toExponential(2)}  ` +
    `wav len ${wav.length}/${rwav.length} SNR ${snr(rwav, wav).toFixed(1)} dB  ` +
    `acoustic ${(t1 - t0).toFixed(0)} ms vocoder ${(t2 - t1).toFixed(0)} ms for ${(wav.length / 24000).toFixed(2)} s (1 thread)`);
  fs.writeFileSync(path.join(here, "out", `synth${i}.wav`), toWav(wav));
}
