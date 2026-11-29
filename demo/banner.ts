// The README banner: the dot-matrix wordmark and tagline beside a real lens frame (the promise card).
//   node banner.ts → docs/media/banner.png (2400×800, shown at 100% width)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { dotSvg } from '../kept/shared/dotfont.ts'
import { chromiumPath } from './chrome.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const lens = readFileSync(join(here, 'capture', 'meeting', '0001.png')).toString('base64')
const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; width: 2400px; height: 800px; background: #000; color: #f3f3f1; font-family: 'Segoe UI Variable Display', 'Segoe UI', sans-serif; display: flex; align-items: center; }
  .l { padding-left: 140px; width: 1000px; } .l svg { color: #f3f3f1; height: 170px; width: auto; }
  .t { margin-top: 48px; font-size: 54px; font-weight: 600; letter-spacing: -.01em; line-height: 1.15; }
  .s { margin-top: 26px; font: 22px Consolas, monospace; letter-spacing: .1em; color: #8b8b86; text-transform: uppercase; }
  .r { margin-left: 110px; width: 1012px; height: 506px; border-radius: 30px; border: 1px solid #262624; background: #000; box-shadow: 0 0 160px rgba(109,255,134,.12); overflow: hidden; }
  .r img { width: 100%; height: 100%; display: block; }
  .cap { position: absolute; left: 1250px; top: 690px; font: 18px Consolas, monospace; letter-spacing: .1em; color: #4a4a47; text-transform: uppercase; }
</style>
<div class="l">${dotSvg('KEPT', 24)}<div class="t">Promises, kept before<br>the conversation ends.</div><div class="s">An AI chief of staff for Even Realities G2</div></div>
<div class="r"><img src="data:image/png;base64,${lens}"></div>
<div class="cap">Real G2 lens frame · Even Hub simulator</div>`

const browser = await chromium.launch({ executablePath: chromiumPath() })
const page = await browser.newPage({ viewport: { width: 2400, height: 800 } })
await page.setContent(html)
await page.screenshot({ path: join(here, '..', 'docs', 'media', 'banner.png') })
await browser.close()
console.log('wrote docs/media/banner.png')
