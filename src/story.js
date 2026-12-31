import { connect } from './storage.js'

const $ = (id) => document.getElementById(id)
const stages = [
  [
    '01 / Detection',
    'Find the display',
    'Our first pipeline used one model to locate an LCD and a second to read the crop. It kept much of the printed text on the housing away from the reader.',
    'Green outline · detected display',
    'LCD display'
  ],
  [
    '02 / Localization',
    'Match the digit row',
    'The detector now finds two things, the screen and the digits. When their positions disagree, the scanner looks again at higher magnification.',
    'Orange outline · candidate digits',
    'Paired detections'
  ],
  [
    '03 / Preprocessing',
    'Keep codes out',
    'The small number on the left identifies a register. Where the boundary is clear, we cover this strip with nearby background pixels before recognition.',
    'Hatching · area masked before OCR',
    'Masked register code'
  ],
  [
    '04 / Recognition',
    'Read every digit',
    'The reader sees a fixed-height image and predicts a sequence of digits. The decoder merges repeated tokens and drops blanks. Leading zeros stay intact.',
    'Full reader · 00001',
    'Reading · 00001'
  ]
]
const buttons = [...$('steps').children]
buttons.forEach(
  (btn, i) =>
    (btn.onclick = () => {
      buttons.forEach((el) => el.setAttribute('aria-pressed', String(el === btn)))
      $('diagram').dataset.step = i
      ;['stepLabel', 'stepHeading', 'stepCopy', 'stepNote', 'diagramBadge'].forEach(
        (id, k) => ($(id).textContent = stages[i][k])
      )
    })
)

const response = await fetch('/src/benchmark.json')
const data = await response.json()
for (const key of ['crops', 'readers']) {
  const chart = $(key)
  chart.className = 'barchart'
  for (const [name, value] of data[key]) {
    const item = document.createElement('div')
    item.className = 'plotRow'
    const label = document.createElement('span'),
      bar = document.createElement('div'),
      fill = document.createElement('i'),
      n = document.createElement('strong')
    label.textContent = name
    fill.style.width = (value / data.meters) * 100 + '%'
    bar.append(fill)
    n.textContent = value
    item.append(label, bar, n)
    chart.append(item)
  }
  const detail = document.createElement('details')
  detail.innerHTML =
    '<summary>Numeric and exact counts</summary><table><thead><tr><th>Method</th><th>Value</th><th>Exact</th></tr></thead><tbody></tbody></table>'
  for (const row of data[key]) {
    const tr = detail.querySelector('tbody').insertRow()
    row.slice(0, 3).forEach((text) => (tr.insertCell().textContent = text))
  }
  chart.parentNode.append(detail)
}
const { detector, Lite, Tiny } = data.modelBytes
const total = detector + Lite
const mb = (bytes) => (bytes / 1e6).toFixed(2) + ' MB'
for (const [name, bytes] of [['Lite', Lite], ['Tiny', Tiny]]) {
  const row = document.createElement('div')
  row.className = 'plotRow'
  const label = document.createElement('span')
  label.textContent = name
  const bar = document.createElement('div')
  bar.setAttribute('role', 'img')
  bar.setAttribute('aria-label', 'Detector ' + mb(detector) + ', reader ' + mb(bytes))
  for (const size of [detector, bytes]) {
    const part = document.createElement('i')
    part.style.width = (100 * size) / total + '%'
    bar.append(part)
  }
  const value = document.createElement('strong')
  value.textContent = mb(detector + bytes)
  row.append(label, bar, value)
  $('sizes').append(row)
}
connect().catch(() => {})
