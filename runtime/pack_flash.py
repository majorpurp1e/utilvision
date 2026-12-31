"""Pack the optimized detector and Tiny reader for Flash's WASM path."""
from pathlib import Path
import hashlib
import struct
import sys

import numpy as np
from onnxruntime.tools.ort_format_model.ort_flatbuffers_py.fbs.InferenceSession import InferenceSession


def pack(src, dest):
    data = src.read_bytes()
    graph = InferenceSession.GetRootAs(data).Model().Graph()
    base = np.frombuffer(data, dtype=np.uint8).ctypes.data
    parts = []
    for i in range(graph.InitializersLength()):
        tensor = graph.Initializers(i)
        if tensor.DataType() != 1 or tensor.DimsLength() < 2 or tensor.RawDataLength() < 2048:
            continue
        buf = tensor.RawDataAsNumpy()
        weights = buf.view('<f4')
        if weights.size % 64:
            continue
        groups = weights.reshape(-1, 64)
        scales = np.abs(groups).max(axis=1, keepdims=True) / np.float32(127)
        scales[scales == 0] = 1
        codes = np.rint(groups / scales).clip(-127, 127).astype('i1')
        parts.append((buf.ctypes.data - base, weights.size, scales.astype('<f4').tobytes() + codes.tobytes()))

    parts.sort()
    out = bytearray(struct.pack('<4sII', b'UVQ1', len(data), len(parts)))
    for offset, count, _ in parts:
        out += struct.pack('<II', offset, count)
    end = 0
    for offset, count, payload in parts:
        if offset < end or offset % 4:
            raise ValueError('Unexpected ORT tensor layout')
        out += data[end:offset] + payload
        end = offset + count * 4
    out += data[end:]
    dest.write_bytes(out)
    print(dest.name, len(parts), len(out), hashlib.sha256(out).hexdigest())


if __name__ == '__main__':
    src, out = map(Path, sys.argv[1:])
    out.mkdir(parents=True, exist_ok=True)
    for name, target in [('display', 'flash-display'), ('tiny', 'flash')]:
        files = [p for p in src.glob('*.ort') if p.name.split('.')[0] == name]
        if len(files) != 1:
            raise ValueError(f'Expected one optimized ORT file for {name}')
        pack(files[0], out / (target + '.uvq'))
