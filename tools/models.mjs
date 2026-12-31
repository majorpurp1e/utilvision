// Corresponds to v2.0/SHA256SUMS at this immutable Hub revision.
export const revision = '825c261d85de5992bb20927c10b1537a00d3ff52'
export const repository = 'majorpurple/utilvision-onnx'
export const modelHub = 'https://huggingface.co/' + repository
export const hashes = {
  display: '1edcfe3ed51a8e6a43b6092ce641578244789e12fcbc80b09bb3a0924923dac0',
  lite: '0da94021fb33310b53f471caa5133252e4523bb5cb05cc2060caa942971c9394',
  full: '6c81a94c2a8a0145e3847832209ccdeb28fc0af9874010d5b5631d02327724fa'
}

export async function verifyHub(files) {
  const url = 'https://huggingface.co/api/models/' + repository + '/revision/' + revision + '?blobs=true'
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw Error('Cannot verify model revision (' + res.status + ')')
  const hub = await res.json()
  if (hub.sha !== revision) throw Error('Wrong Hub revision')
  for (const profile of Object.keys(hashes)) {
    const name = profile + '.onnx'
    const record = hub.siblings.find((x) => x.rfilename === 'v2.0/' + name)
    const target = files['/weights/' + name]
    if (record?.lfs?.sha256 !== target.sha || record.size !== target.size)
      throw Error(name + ' mismatched Hub artifact')
  }
  console.log('Verified model files against ' + revision)
}
