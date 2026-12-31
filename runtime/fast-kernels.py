"""Run in build/MinSizeRel with emsdk_env.sh loaded. Leave standard objects untouched."""
import concurrent.futures, pathlib, shlex, subprocess, sys, os
def commands(target):
    return subprocess.check_output(['ninja','-t','commands',target],text=True).splitlines()
folder=pathlib.Path('fast')
folder.mkdir(exist_ok=True)
def build(line):
    args=shlex.split(line)
    i=args.index('-MD')
    target=folder/pathlib.Path(args[-1]+'.o').name
    subprocess.run([*args[:i],'-O3','-c',args[-1],'-o',str(target)],check=True)
    return str(target)
if 'compile' in sys.argv:
    cmds=[s for s in commands('onnxruntime_mlas') if ' -c ' in s and 'CMakeFiles/onnxruntime_mlas.dir/' in s]
    assert len(cmds)>20
    with concurrent.futures.ThreadPoolExecutor(2) as p: objects=list(p.map(build,cmds))
    assert len(set(objects))==len(objects)
    subprocess.run(['emar','rcs','fast/libonnxruntime_mlas.a',*objects],check=True)
    print('Speed-optimized MLAS',len(objects))
if 'link' in sys.argv:
    line=commands('onnxruntime_webassembly')[-1]
    name='ort-wasm-simd-threaded.mjs'
    # Keep the basename used for threaded worker startup and run the original postprocessor.
    link=shlex.split(line.split(' && ')[1])
    link=[v.replace('libonnxruntime_mlas.a','fast/libonnxruntime_mlas.a') if v=='libonnxruntime_mlas.a' else v for v in link]
    link[link.index('-Os')]='-O3'
    link[link.index('-o')+1]='fast/'+name
    subprocess.run(link,check=True)
    subprocess.run(['node','../wasm_post_build.js',name],cwd=folder,check=True)
