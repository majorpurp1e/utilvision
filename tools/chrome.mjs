import { modelHub, revision } from './models.mjs'

export function template(page, about) {
  const code = 'https://github.com/majorpurp1e/utilvision'
  const hub = modelHub
  return page
    .replaceAll('@@MODEL_REVISION@@', revision)
    .replace(
      '<!--COMMON-->',
      '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#103f36"><link rel="icon" href="/src/mark.svg"><link rel="apple-touch-icon" href="/src/icon-192.png"><link rel="manifest" href="/src/site.webmanifest"><link rel="stylesheet" href="/src/site.css">'
    )
    .replace(
      '<!--TOP-->',
      '<a class="skip" href="#main">Skip to content</a><header><div class="wrap bar">' +
        '<a href="/" class="brand"><img src="/src/mark.svg" width="35" height="35" alt="">UtilVision</a>' +
        '<nav aria-label="Main"><a href="/" ' +
        (!about ? 'aria-current="page"' : '') +
        '>{{ScanLine}}Reader</a>' +
        '<a href="/about.html" ' +
        (about ? 'aria-current="page"' : '') +
        '>{{Workflow}}Architecture</a></nav>' +
        '<div class="away"><a href="' +
        code +
        '">GitHub{{ArrowUpRight}}</a><a href="' +
        hub +
        '">Hugging Face{{ArrowUpRight}}</a></div></div></header>' +
        '<div id="newVersion" class="wrap" role="status" hidden>' +
        '<span>A reader update is ready.</span><a href="/update.html">Update now {{RefreshCw}}</a></div>'
    )
    .replace(
      '<!--END-->',
      '<footer class="wrap"><span>{{ShieldCheck}} Photos stay on this device</span><div><a href="/about.html#models">Model files</a><a href="/about.html#credits">Credits</a><a href="' +
        code +
        '">GitHub</a><a href="' +
        hub +
        '">Hugging Face{{ArrowUpRight}}</a></div></footer>'
    )
}
