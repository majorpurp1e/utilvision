// Corresponds to v2.1/SHA256SUMS at this immutable Hub revision.
export const revision = 'b1fbcdd526adf2080005b8f1bbe522dc6f5fd7df'
export const repository = 'majorpurple/utilvision-onnx'
export const modelHub = 'https://huggingface.co/' + repository
export const hashes = {
  display: '1edcfe3ed51a8e6a43b6092ce641578244789e12fcbc80b09bb3a0924923dac0',
  tiny: '7279443626f653658eb41e4c534cc4b3e1869773a53faa5d96e93770f0437ddf',
  full: '6c81a94c2a8a0145e3847832209ccdeb28fc0af9874010d5b5631d02327724fa'
}

// Each runtime pair and the optimized graphs must be released together.
export const browserFiles = {
  'runtime/ort-wasm-simd-threaded.mjs': '0bbe24bd34fa188ef0682aab6d3050e219f7bebc0b9da4d5b6b433de78263141',
  'runtime/ort-wasm-simd-threaded.wasm': 'fe48f94d1c659194ffaee796d830f52c1db8f0bf80d08d540898d6efbab64e66',
  'weights/display.uvp': '800e98ef2942c824ff5ed87464d98f8809e8e1dc971065941cd6034eeeaf72c4',
  'weights/tiny.uvp': '44b0b6d268880bd554695cec9a268468d5b5a71c3cd4e4403614a55f932773b7',
  'weights/flash-display.uvq': 'cd5e044e6a9558fdb86d8d65d30421c36e01df1a4e0357182bf700634544454a',
  'weights/flash.uvq': 'c7e438a186828d54c6805688a76e140aec1d0a5402e99e62f4e25a3165f4ba98',
  'weights/full.ort': 'b8302516ad0f4c7d87a71c59feec0cdb8d2a68b9136f04df357f315bc52ff769'
}

export async function verifyHub(files) {
  const url = 'https://huggingface.co/api/models/' + repository + '/revision/' + revision + '?blobs=true'
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw Error('Cannot verify model revision (' + res.status + ')')
  const hub = await res.json()
  if (hub.sha !== revision) throw Error('Wrong Hub revision')
  for (const profile of Object.keys(hashes)) {
    const name = profile + '.onnx'
    const record = hub.siblings.find((x) => x.rfilename === 'v2.1/' + name)
    const target = files['/weights/' + name]
    if (record?.lfs?.sha256 !== target.sha || record.size !== target.size)
      throw Error(name + ' mismatched Hub artifact')
  }
  console.log('Verified model files against ' + revision)
}
