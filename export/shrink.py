"""Smaller model files for the browser.
fp16: weights stored as float16 with a Cast to float32 in front (compute stays fp32; halves the download).
int8: onnxruntime dynamic quantization (MatMul/Gemm weights int8)."""
import os, sys
import numpy as np, onnx
from onnx import helper, numpy_helper, TensorProto
from onnxruntime.quantization import quantize_dynamic, QuantType

SRC = sys.argv[1]; DST = sys.argv[2]
os.makedirs(os.path.join(DST, "fp16"), exist_ok=True); os.makedirs(os.path.join(DST, "int8"), exist_ok=True)


def fp16_storage(src, dst):
    m = onnx.load(src)
    g = m.graph
    new_inits, casts = [], []
    for init in g.initializer:
        if init.data_type == TensorProto.FLOAT and np.prod(init.dims) >= 1024:
            arr = numpy_helper.to_array(init).astype(np.float16)
            h = numpy_helper.from_array(arr, init.name + "__fp16")
            new_inits.append(h)
            casts.append(helper.make_node("Cast", [h.name], [init.name], to=TensorProto.FLOAT, name=init.name + "__cast"))
        else:
            new_inits.append(init)
    del g.initializer[:]
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(casts + nodes)
    onnx.checker.check_model(m)
    onnx.save(m, dst)


for f in sorted(os.listdir(SRC)):
    if not f.endswith(".onnx") or "_c1" in f:
        continue
    fp16_storage(os.path.join(SRC, f), os.path.join(DST, "fp16", f))
    quantize_dynamic(os.path.join(SRC, f), os.path.join(DST, "int8", f), weight_type=QuantType.QInt8,
                     op_types_to_quantize=["MatMul", "Gemm"])
    for v in ("fp16", "int8"):
        print(v, f, round(os.path.getsize(os.path.join(DST, v, f)) / 1e6, 1), "MB")
