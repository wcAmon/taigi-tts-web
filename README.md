# taigi-tts-web

Guā-hâng 外行 Taigi TTS ([Ryanjelly/gua-hang-taigi-tts](https://huggingface.co/Ryanjelly/gua-hang-taigi-tts) @ `c436620d`)
running entirely in the browser: the text front end ported to JS, the neural parts as ONNX on onnxruntime-web
([wcamon/gua-hang-taigi-tts-onnx](https://huggingface.co/wcamon/gua-hang-taigi-tts-onnx)). Your server hosts the built
`dist/` folder; any page imports the SDK from it. No speech leaves the user's browser. Companion of
[wcAmon/taiwan-tts-collection](https://github.com/wcAmon/taiwan-tts-collection) (the server-side wrapper).

網頁版台語語音合成 SDK：文字前處理改寫成 JS，神經網路用 onnxruntime-web 在瀏覽器裡跑，伺服器只負責提供檔案。

Only the `learned` voice (checkpoint c2) is shipped: it zeroes the sandhi fields, so the MOE part-of-speech tables
and the rule-based sandhi module are not needed in the browser.

## Use

```html
<script type="module">
  import { TaigiTTS } from "https://your-server/taigi-tts/taigi-tts.js";
  const tts = await TaigiTTS.load({ onProgress: (p) => console.log(p.loaded / p.total) });
  button.onclick = () => tts.speak("歹勢，我毋知影。");          // streams sentence by sentence
  const { audio, sampleRate } = await tts.synthesize("伊真古錐！"); // Float32Array, 24 kHz
  const wav = TaigiTTS.toWav(audio);
  await tts.tailo("我欲去學校讀冊。");                            // [{sentence, line}]
</script>
```

### Input check

```js
const r = await tts.check("我明天要去學校。");          // in the worker, after TaigiTTS.load()
// or without the models (~2 MB, main thread or Node):
import { TaigiText } from "https://your-server/taigi-tts/taigi-text.js";
const tx = await TaigiText.load();                       // Node: TaigiText.load({ base: "https://…/taigi-tts/" })
const r2 = tx.check("我買iPhone，真好用。");
// r = {ok, text, sentences: [{text, line, index}], counts: {error, warning, info},
//      issues: [{type, level, text, index, length, sentence, message, suggestion?, alternatives?, reading?}]}
```

`ok` is false when something would not be spoken. Types: `unknown_char`, `dropped_latin`, `unread_digits`,
`invalid_tailo`, `foreign_char` (error); `mandarin` (with `suggestion`), `ignored_char`, `no_speech` (warning); `ambiguous` (info).

`ok` is true when nothing would be left unspoken (no errors). Warnings and info are spoken anyway. With an LLM writing the Taigi text, retry only on errors:

```js
let text = await llm(prompt);
for (let n = 0; n < 3; n++) {
  const r = tx.check(text);
  if (r.ok) break;
  const fix = r.issues.filter((i) => i.level === "error").map((i) => "- " + i.message).join("\n");
  text = await llm(prompt + "\n\n上一版：" + text + "\n問題：\n" + fix + "\n請修正後只輸出台文。");
}
```
`index`/`length` are UTF-16 offsets into `text.normalize("NFC")`. The Mandarin list is `sdk/src/mandarin.js`; on the
41,836 Common Voice + MOE sentences (real Taigi) it warns on 60. Multi-character Mandarin words are flagged only where
they line up with the segmentation, single characters only when they stand alone.

`load` options: `precision` `fp16` (default, 64 MB) | `fp32` (128 MB), `backend` `wasm` | `webgpu`, `threads` (needs a
cross-origin-isolated page, else 1), `debug`. Synthesis options: `seed`, `accent` (`moe` | `suisiann`), `steps` (10),
`temperature` (0.667), `lengthScale` (1.0; larger is slower), `signal`, `onChunk`.
Models are kept in Cache Storage under the manifest version; first load is about 70 MB.

### The lexicon is built in the browser

The MOE 臺灣台語常用詞辭典 is CC BY-ND 3.0 TW, so no file derived from it is shipped. `dist/frontend/kautian.ods` is the
spreadsheet byte for byte as upstream ships it; on the first load the browser (or Node) reads it (`src/ods.js`, a port
of upstream `ods2tsv.py`) and builds the lexicon (`src/build-lexicon.js`, a port of `frontend.build("clean")`), adding
`base.json`: the other sources, already aligned (台華線頂 CC BY-SA 4.0, iTaigi CC0, Common Voice CC0, G3b rows).
The result is kept in Cache Storage next to the models, and `TaigiTTS` and `TaigiText` share it. First load: +4.5 MB
download, about 1.5 s to build on a desktop (more on a phone); later loads read the cache (~0.1 s).

## Quick start

```sh
git clone https://github.com/wcAmon/taigi-tts-web && cd taigi-tts-web/sdk
npm ci
node fetch-assets.mjs   # models + data from Hugging Face into ../assets (pinned, sha256-checked; ~200 MB)
node build.mjs          # -> ../dist
node server.mjs 7890    # http://127.0.0.1:7890/ : the demo page; serve dist/ under any path
```

`server.mjs` sends the headers multithreaded WASM needs (`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: cross-origin`) and brotli. Any static
server works if it sends those; without them the SDK runs single-threaded (about 3× slower). GitHub Pages cannot set them.

## Layout

| path | what |
| --- | --- |
| `assets/` | build inputs (not in git): `node sdk/fetch-assets.mjs`, or made by `export/` from upstream |
| `upstream/` | only to remake assets: the model snapshot (`hf download Ryanjelly/gua-hang-taigi-tts --revision c436620d4d06566b3d2cbef76ea152906dc3f34c --local-dir upstream`) |
| `export/` | Python (uv): `export_onnx.py` (torch -> ONNX), `shrink.py` (fp16 storage), `dump_frontend.py` (base.json; `export/ref/lexicon.json`, Python's lexicon as a local reference; parity corpus), `gen_tables.py` (-> sdk/src/tables.js), `ref_synth.py`, `parity.py` |
| `sdk/src/` | the SDK: `tailo` `normalize` `frontend` `ctx` `segmenter` `tokens` (front end ports), `ods` `build-lexicon` (lexicon from the MOE spreadsheet), `store` (cache), `check` `mandarin` (input check), `synth` (length regulation, Euler, iSTFT), `worker`, `index`, `taigi-text` |
| `sdk/test/` | `ods_parity.mjs` (ODS rows vs upstream TSV), `lexicon_parity.mjs` (built lexicon vs Python's), `parity_frontend.mjs [corpus]`, `parity_synth.mjs [models dir]` (onnxruntime-node), `check_demo.mjs` |
| `dist/` | build output: serve it |

## Remaking the assets from upstream

```sh
hf download Ryanjelly/gua-hang-taigi-tts --revision c436620d4d06566b3d2cbef76ea152906dc3f34c --exclude "samples/*" "assets/*" --local-dir upstream
cd export && uv sync
uv run python export_onnx.py                                   # -> assets/models/fp32 (c1 and c2)
uv run python shrink.py ../assets/models/fp32 ../assets/models # -> assets/models/fp16 (and int8, unused)
uv run python dump_frontend.py [--full]                        # -> assets/frontend, licences; export/ref + export/parity (local only)
uv run python gen_tables.py && uv run python ref_synth.py
cd ../sdk && node build.mjs
node test/ods_parity.mjs && node test/lexicon_parity.mjs && node test/parity_frontend.mjs [../export/parity/corpus_full.jsonl] && node test/parity_synth.mjs
```

`export/ref/` and `export/parity/` hold data derived from the MOE dictionary (Python's lexicon, MOE example
sentences): they are for the parity tests on your machine and are kept out of git.

## Checked

- Lexicon: built from kautian.ods in JS, byte-identical to Python's (89,012 words); the ODS rows of the 7 sheets
  read are identical to upstream's TSV cache.
- Front end: 41,836 / 41,836 sentences (all Common Voice nan-tw lines + all MOE 例句) give the same Tâi-lô line and
  the same tokens as the Python. Difference by design: a sentence with no syllables gives an empty line and is
  skipped (upstream raises IndexError).
- ONNX vs torch: max abs diff < 1e-4. JS synth vs torch with the same noise: SNR 85–93 dB (fp32), 28–42 dB (fp16 storage).
- Noise comes from a seeded JS PRNG, so audio is not sample-identical to the Python server's for the same seed.

## Licences

Code: MIT (`LICENSE`; the front end is a port of Guā-hâng TTS's MIT code). Weights, data derived from them and synthesized audio: CC BY-SA 4.0 (Ryan Jelinek; speaker
Ông Siù-iông 王秀容, Suí-siann). The MOE 臺灣台語常用詞辭典 (CC BY-ND 3.0 TW) is shipped only as the unmodified
`kautian.ods`, as upstream does; the lexicon derived from it is built in each user's browser and never distributed
(`export/ref/` holds Python's copy for the parity test: keep it out of any public repo). See `dist/frontend/SOURCES.md`.
Do not use the voice to impersonate anyone.
