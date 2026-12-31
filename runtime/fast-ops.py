"""Optimize the active CPU kernels and use the speed-oriented MLAS archive. Run from MinSizeRel."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import subprocess, shlex,sys
def ninja(target):
    return subprocess.check_output(['ninja','-t','commands',target],text=True).splitlines()
folder=Path("tuned")
folder.mkdir(exist_ok=True)
names=set('activations element_wise_ops gemm matmul softmax softmax_shared conv layer_norm layer_norm_impl pool concat reshape slice split squeeze transpose upsample gelu fused_activation fused_conv fused_matmul skip_layer_norm reduce_ops quick_gelu'.split())
def compile_one(line):
    args=shlex.split(line)
    source=Path(args[-1])
    if source.stem not in names:return None
    old=args[args.index('-o')+1]
    new=str(folder/('_'.join(source.parts[-3:])+'.o'))
    subprocess.run([*args[:args.index('-MD')],'-O3','-c',str(source),'-o',new],check=True)
    return (old,new)
if 'compile' in sys.argv:
    cmds=ninja("onnxruntime_providers")
    with ThreadPoolExecutor(6) as executor:
        replacements=dict(i for i in executor.map(compile_one,[s for s in cmds if ' -c ' in s and 'CMakeFiles/onnxruntime_providers.dir/' in s]) if i)
    assert len(replacements)==len(set(replacements.values())) and len(replacements)>=16
    library=shlex.split(cmds[-1].split(" && ")[2])
    files=[replacements.get(k,k) for k in library[3:]]
    assert len(set(files)&set(replacements.values()))==len(replacements)
    subprocess.run(['emar','rcs','tuned/libonnxruntime_providers.a',*files],check=True)
    print('Recompiled math and tensor kernels',len(replacements),flush=True)
if 'link' in sys.argv:
    link=shlex.split(ninja('onnxruntime_webassembly')[-1].split(' && ')[1])
    for key,base in [('libonnxruntime_mlas.a','fast/'),('libonnxruntime_providers.a','tuned/')]:
        link[link.index(key)]=base+key
    link[link.index('-Os')]='-O3'
    name='ort-wasm-simd-threaded.mjs'
    link[link.index('-o')+1]='tuned/'+name
    subprocess.run(link,check=True)
    subprocess.run(['node','../wasm_post_build.js',name],cwd=folder,check=True)
