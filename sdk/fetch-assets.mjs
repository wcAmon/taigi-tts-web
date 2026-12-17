// node fetch-assets.mjs: download the build inputs into ../assets/ from Hugging Face (pinned revisions, sha256 checked).
//   models + front-end data: https://huggingface.co/wcamon/gua-hang-taigi-tts-onnx (CC BY-SA 4.0)
//   kautian.ods (unmodified, CC BY-ND 3.0 TW), acoustic.json, licences: https://huggingface.co/Ryanjelly/gua-hang-taigi-tts
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const A = path.resolve(import.meta.dirname, "..", "assets");
const lock = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "assets.lock.json"), "utf8"));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let bad = 0;
for (const f of lock.files) {
  const dst = path.join(A, f.path);
  if (fs.existsSync(dst) && sha(fs.readFileSync(dst)) === f.sha256) { console.log("ok      ", f.path); continue; }
  const url = `https://huggingface.co/${f.repo}/resolve/${f.rev}/${f.file.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url);
  if (!res.ok) { console.error("HTTP", res.status, url); bad++; continue; }
  const b = Buffer.from(await res.arrayBuffer());
  if (sha(b) !== f.sha256) { console.error("sha256 mismatch:", f.path); bad++; continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, b);
  console.log("fetched ", f.path, (b.length / 1e6).toFixed(1), "MB");
}
process.exit(bad ? 1 : 0);
