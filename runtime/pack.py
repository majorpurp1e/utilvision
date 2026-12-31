"""Encode only FP32 initializer spans with an exact half-precision representation."""
import sys,struct,pathlib,hashlib
import numpy as np
from onnxruntime.tools.ort_format_model.ort_flatbuffers_py.fbs.InferenceSession import InferenceSession

def pack(path, out):
    data = path.read_bytes()
    g = InferenceSession.GetRootAs(data).Model().Graph()
    root = np.frombuffer(data,dtype=np.uint8).ctypes.data
    parts = []
    for i in range(g.InitializersLength()):
        t = g.Initializers(i)
        if t.DataType()!=1 or t.RawDataLength()<128: continue
        buf=t.RawDataAsNumpy()
        a=buf.view('<f4')
        with np.errstate(over='ignore'):
            half=a.astype('<f2')
        if half.astype('<f4').tobytes()==a.tobytes():
            parts.append((buf.ctypes.data-root,len(buf),half.tobytes()))
    parts.sort()
    compressed=bytearray(struct.pack('<4sII',b'UVP1',len(data),len(parts)))
    for start,size,_ in parts:
        compressed += struct.pack('<II',start,size)
    pos=0
    for start,size,payload in parts:
        assert start>=pos and start%4==0 and size%4==0
        compressed += data[pos:start]+payload
        pos=start+size
    compressed+=data[pos:]
    dest=out/(path.stem.split('.')[0]+('.uvp' if parts else '.ort'))
    dest.write_bytes(compressed if parts else data)
    print(dest.name,len(parts),len(data),dest.stat().st_size,hashlib.sha256(data).hexdigest())

if __name__=='__main__':
    src,out=map(pathlib.Path,sys.argv[1:])
    out.mkdir(exist_ok=True,parents=True)
    for name in sorted(src.glob('*.ort')): pack(name,out)
