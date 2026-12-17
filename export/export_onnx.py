"""Export Guā-hâng's neural parts to ONNX for onnxruntime-web.

encoder_{c1,c2}.onnx  tok [1,L,8] int64            -> mu [1,100,L], logw [1,1,L]
flow_{c1,c2}.onnx     x, mu [1,100,T], mask [1,1,T], t [1] -> velocity [1,100,T]  (one Euler step's estimator)
vocos.onnx            mel [1,100,F]                -> re, im [1,513,F]  (iSTFT is done in JS)

Length regulation, the Euler loop, noise, denormalisation and iSTFT live in the SDK.
"""
import json
import os
import sys

import torch
from safetensors.torch import load_file

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "upstream")
sys.path.insert(0, os.path.join(ROOT, "taigi_tts_lib"))
import model as Mdl  # noqa: E402
import vocos_model  # noqa: E402

Mdl.MATMUL_CONV = False


def _sequence_mask(length, max_length=None):
    # upstream calls int(max_length), which freezes the length into a traced graph
    if max_length is None:
        max_length = length.max()
    x = torch.arange(max_length, dtype=length.dtype, device=length.device)
    return x.unsqueeze(0) < length.unsqueeze(1)


def _rope_no_cache(self, x):
    # rebuild every call so no length is captured as a constant
    seq_len = x.shape[0]
    theta = 1.0 / (self.base ** (torch.arange(0, self.d, 2, device=x.device).float() / self.d))
    idx = torch.arange(seq_len, device=x.device).float()
    it = torch.einsum("n,d->nd", idx, theta)
    it2 = torch.cat([it, it], dim=1)
    self.cos_cached = it2.cos()[:, None, None, :]
    self.sin_cached = it2.sin()[:, None, None, :]


Mdl.sequence_mask = _sequence_mask
Mdl.RotaryPositionalEmbeddings._build_cache = _rope_no_cache
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "assets", "models", "fp32")
os.makedirs(OUT, exist_ok=True)
OPSET = 17


class EncoderWrap(torch.nn.Module):
    def __init__(self, m):
        super().__init__()
        self.enc = m.encoder

    def forward(self, tok):
        x_lengths = torch.full((1,), tok.shape[1], dtype=torch.long)
        mu, logw, _ = self.enc(tok, x_lengths)
        return mu, logw


class FlowWrap(torch.nn.Module):
    def __init__(self, m):
        super().__init__()
        self.est = m.decoder.estimator

    def forward(self, x, mu, mask, t):
        return self.est(x, mask, mu, t[0])


class VocosWrap(torch.nn.Module):
    def __init__(self, v):
        super().__init__()
        self.backbone, self.out = v.backbone, v.head.out

    def forward(self, mel):
        x = self.out(self.backbone(mel)).transpose(1, 2)
        mag, p = x.chunk(2, dim=1)
        mag = torch.clip(torch.exp(mag), max=1e2)
        return mag * torch.cos(p), mag * torch.sin(p)


def export(mod, args, path, inputs, outputs, axes):
    torch.onnx.export(mod, args, path, input_names=inputs, output_names=outputs, dynamic_axes=axes,
                      opset_version=OPSET, dynamo=False, do_constant_folding=True)
    print("wrote", path, f"{os.path.getsize(path) / 1e6:.1f} MB")


def main():
    meta = json.load(open(os.path.join(ROOT, "models", "acoustic.json"), encoding="utf-8"))
    for arm in ("c1", "c2"):
        m = Mdl.MatchaTaigi(meta["field_sizes"], meta["n_mels"], meta["mel_mean"], meta["mel_std"])
        m.load_state_dict(load_file(os.path.join(ROOT, "models", arm + ".safetensors")))
        m.eval()
        L = 37
        tok = torch.ones(1, L, 8, dtype=torch.long)
        with torch.no_grad():
            export(EncoderWrap(m), (tok,), os.path.join(OUT, f"encoder_{arm}.onnx"), ["tok"], ["mu", "logw"],
                   {"tok": {1: "L"}, "mu": {2: "L"}, "logw": {2: "L"}})
            T = 64
            x, mu = torch.randn(1, 100, T), torch.randn(1, 100, T)
            mask = torch.ones(1, 1, T)
            t = torch.tensor([0.3])
            export(FlowWrap(m), (x, mu, mask, t), os.path.join(OUT, f"flow_{arm}.onnx"), ["x", "mu", "mask", "t"],
                   ["v"], {"x": {2: "T"}, "mu": {2: "T"}, "mask": {2: "T"}, "v": {2: "T"}})
    vocos_model.WEIGHTS = os.path.join(ROOT, "models", "vocos-mel-24khz", "vocos.safetensors")
    v = vocos_model.load("cpu")
    with torch.no_grad():
        export(VocosWrap(v), (torch.randn(1, 100, 50),), os.path.join(OUT, "vocos.onnx"), ["mel"], ["re", "im"],
               {"mel": {2: "F"}, "re": {2: "F"}, "im": {2: "F"}})


if __name__ == "__main__":
    main()
