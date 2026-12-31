// Old workers serve "/" and "/release.json" from their own shell, even with a query string.
// This separate entry point checks the live build and only activates a matching worker.
const sw = navigator.serviceWorker
const heading = document.getElementById('title')
const detail = document.getElementById('status')
const retry = document.getElementById('retry')
const progress = document.querySelector('progress')

async function update(signal) {
  if (!sw || !window.caches) throw Error('storage')
  const options = { cache: 'no-store', redirect: 'error', signal }
  const live = await fetch('/current.json', options)
  if (!live.ok) throw Error('unavailable')
  const { id } = await live.json()
  if (!/^[0-9a-f]{12}$/.test(id)) throw Error('unavailable')
  let reg = await sw.getRegistration('/')
  if (!reg?.active) reg = await sw.register('/sw.js', { updateViaCache: 'none' })
  else await reg.update()

  let requested, checked
  const worker = reg.installing
  while (!signal.aborted) {
    const next = reg.waiting
    if (next && next !== requested) {
      requested = next
      next.postMessage({ type: 'activate-release', id })
    }
    // A previously waiting worker may have been superseded while this page was loading.
    // Check the actual controlling release, never the registration alone.
    const active = sw.controller
    if (active && active.state === 'activated' && active !== checked) {
      checked = active
      const response = await fetch('/release.json', options)
      if (response.ok && (await response.json()).id === id) {
        location.replace('/#models')
        return
      }
    }
    if (worker?.state === 'redundant' && !reg.installing && !reg.waiting) throw Error('incomplete')
    heading.textContent = 'Updating the reader'
    detail.textContent = 'Keep this tab open while we verify the files. Updating a saved Full reader can take a few minutes.'
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

function failed(reason) {
  progress.hidden = true
  heading.textContent = 'Couldn’t finish the update'
  detail.textContent = reason === 'storage'
    ? 'Open this link in a browser with site storage enabled to use the offline reader.'
    : 'Check your connection and available storage, then try again. You can return to your saved reader in the meantime.'
  retry.hidden = false
  retry.onclick = () => location.reload()
}
const controller = new AbortController()
const timer = setTimeout(() => {
  controller.abort()
  failed('timeout')
}, 300000)
update(controller.signal).catch((e) => failed(e.message)).finally(() => clearTimeout(timer))
