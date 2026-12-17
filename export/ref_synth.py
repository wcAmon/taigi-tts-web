"""Reference audio from the original torch model with given noise, for the JS synth parity test.
parity/synth/<i>.json {text, line, tokens, T, frames}; <i>.noise.f32, <i>.mel.f32, <i>.wav.f32"""
import json, os, sys
import numpy as np, torch
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "upstream"))
from gua_hang_tts import GuaHangTTS, N_STEPS, TEMP, LSCALE

tts = GuaHangTTS(sandhi="learned", threads=4)
m = tts.model
OUT = os.path.join(HERE, "parity", "synth"); os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(3)
for i, text in enumerate(["歹勢，我毋知影。", "我明仔載早起6點半就愛出門。", "阮阿媽佇厝內煮飯，伊真古錐！"]):
    line, t2 = tts.reading(text)
    tok, _ = tts.T.encode(line, t2)
    tok = tts.T.arm_view(tok, "C2").astype(np.int64)
    with torch.inference_mode():
        x = torch.from_numpy(tok)[None]
        mu_x, logw, x_mask = m.encoder(x, torch.tensor([x.shape[1]]))
        w_ceil = torch.ceil(torch.exp(logw) * x_mask) * LSCALE
        y_len = int(torch.clamp_min(torch.sum(w_ceil), 1).long())
        T = int(np.ceil(y_len / 4) * 4)
        noise = rng.standard_normal((1, 100, T)).astype(np.float32)
        orig = torch.randn
        torch.randn = lambda shape, generator=None, device=None, dtype=None: torch.from_numpy(noise.copy())
        try:
            mel, _, _ = m.synthesise(x, torch.tensor([x.shape[1]]), N_STEPS, TEMP, LSCALE)
        finally:
            torch.randn = orig
        wav = tts.vocoder.decode(mel)[0].float().numpy()
    peak = float(np.abs(wav).max())
    if peak > 0.99:
        wav = wav * (0.99 / peak)
    json.dump({"text": text, "line": line, "tokens": tok.tolist(), "T": T, "frames": int(mel.shape[-1])},
              open(os.path.join(OUT, f"{i}.json"), "w"), ensure_ascii=False)
    noise.tofile(os.path.join(OUT, f"{i}.noise.f32"))
    mel[0].numpy().astype(np.float32).tofile(os.path.join(OUT, f"{i}.mel.f32"))
    wav.astype(np.float32).tofile(os.path.join(OUT, f"{i}.wav.f32"))
    print(i, text, T, mel.shape, wav.shape)
