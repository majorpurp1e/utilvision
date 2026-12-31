import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

const root = resolve('dist')
const config = JSON.parse(await readFile('vercel.json', 'utf8'))
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]))
const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm'
}
mime['.txt'] = 'text/plain; charset=utf-8'
const port = Number(process.env.PORT || 4175)
http
  .createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
      if (!file.startsWith(root + sep)) throw Error('bad path')
      const data = await readFile(file)
      res.writeHead(200, {
        ...headers,
        'Content-Type': mime[extname(file)] || 'application/octet-stream',
        'Content-Length': data.length
      })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  .listen(port, '127.0.0.1', () => console.log('UtilVision on http://127.0.0.1:' + port))
