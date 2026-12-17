import json, os, sys
import numpy as np, onnxruntime as ort, torch
sys.argv = [sys.argv[0], "/tmp/x"]  # keep export main from running paths
import export_onnx as E
from safetensors.torch import load_file
D = os.path.join(os.path.dirname(__file__), "..", "assets", "models", "fp32")
meta = json.load(open(os.path.join(E.ROOT, "models", "acoustic.json")))
m = E.Mdl.MatchaTaigi(meta["field_sizes"], meta["n_mels"], meta["mel_mean"], meta["mel_std"])
m.load_state_dict(load_file(os.path.join(E.ROOT, "models", "c2.safetensors"))); m.eval()
enc = ort.InferenceSession(f"{D}/encoder_c2.onnx"); flow = ort.InferenceSession(f"{D}/flow_c2.onnx")
voc = ort.InferenceSession(f"{D}/vocos.onnx")
E.vocos_model.WEIGHTS = os.path.join(E.ROOT, "models", "vocos-mel-24khz", "vocos.safetensors")
V = E.VocosWrap(E.vocos_model.load())
rng = np.random.default_rng(0)
for L in (5, 37, 120, 301):
    tok = np.stack([rng.integers(0, n, L) for n in meta["field_sizes"]], -1)[None].astype(np.int64)
    with torch.no_grad():
        mu_t, lw_t = E.EncoderWrap(m)(torch.from_numpy(tok))
    mu_o, lw_o = enc.run(None, {"tok": tok})
    T = 4 * (L // 2 + 3)
    x = rng.standard_normal((1, 100, T)).astype(np.float32); mu = rng.standard_normal((1, 100, T)).astype(np.float32)
    mask = np.ones((1, 1, T), np.float32); mask[..., T - 3:] = 0
    t = np.array([0.4], np.float32)
    with torch.no_grad():
        v_t = E.FlowWrap(m)(*map(torch.from_numpy, (x, mu, mask, t)))
        r_t, i_t = V(torch.from_numpy(mu))
    v_o, = flow.run(None, {"x": x, "mu": mu, "mask": mask, "t": t})
    r_o, i_o = voc.run(None, {"mel": mu})
    print(L, "enc", np.abs(mu_t.numpy() - mu_o).max(), np.abs(lw_t.numpy() - lw_o).max(),
          "flow", np.abs(v_t.numpy() - v_o).max(), "vocos", np.abs(r_t.numpy() - r_o).max())
