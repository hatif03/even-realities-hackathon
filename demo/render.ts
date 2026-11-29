// Renders demo/video.html frame by frame in headless Chromium and pipes the frames into ffmpeg.
//   npm run render                    → demo/out/kept-demo.mp4 (1920×1080, 30 fps, H.264)
//   npm run render -- --stills 3,20,60 → demo/out/still-<t>.png, to review a few moments quickly
// Needs: ffmpeg on PATH, a Chromium (KEPT_CHROMIUM or Playwright's cache), demo/capture/story.json.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { dotLayout, dotSvg } from '../kept/shared/dotfont.ts'
import { chromiumPath } from './chrome.ts'

const FPS = 30
const here = fileURLToPath(new URL('.', import.meta.url))
const out = join(here, 'out')
mkdirSync(out, { recursive: true })

const story = JSON.parse(readFileSync(join(here, 'capture', 'story.json'), 'utf8'))
const layout = dotLayout('KEPT')
const dots = { svg: dotSvg('KEPT', 4), big: dotSvg('KEPT', 22), on: layout.on, cols: layout.cols }

const browser = await chromium.launch({ executablePath: chromiumPath() })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
await page.goto(`file:///${join(here, 'video.html').replace(/\\/g, '/')}`)
const total = (await page.evaluate(([s, d]) => (window as any).init(s, d), [story, dots] as const)) as number
console.log(`video length ${total.toFixed(1)} s`)
console.log(await page.evaluate(() => (window as any).plan_summary()))

const stillsArg = process.argv.indexOf('--stills')
if (stillsArg > 0) {
  for (const t of process.argv[stillsArg + 1].split(',').map(Number)) {
    await page.evaluate((x) => (window as any).renderAt(x), t)
    await page.screenshot({ path: join(out, `still-${t}.png`) })
  }
  console.log(`stills in ${out}`)
} else {
  const file = join(out, 'kept-demo.mp4')
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] })
  const frames = Math.ceil(total * FPS)
  const started = Date.now()
  for (let i = 0; i < frames; i++) {
    await page.evaluate((x) => (window as any).renderAt(x), i / FPS)
    const jpg = await page.screenshot({ type: 'jpeg', quality: 92 })
    if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r))
    if (i % 300 === 0) console.log(`frame ${i}/${frames} · ${((Date.now() - started) / 1000).toFixed(0)} s`)
  }
  ff.stdin.end()
  await new Promise((r) => ff.on('close', r))
  console.log(`wrote ${file}`)
}
await browser.close()
