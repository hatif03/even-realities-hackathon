// Renders demo/video2.html (lens + real app screens, from capture2/) and mixes in the voiceover.
//   node render2.ts                     → out/kept-demo.mp4 (voiceover from demo/vo/ if present)
//   node render2.ts --stills 20,40      → out/v2-still-<t>.png
// Voiceover: one file per line of SCRIPT.md in demo/vo/ (00-hook.m4a, 01-brief.wav, …; any of
// wav/m4a/mp3/aac/ogg). Each chapter lasts as long as its line plus a beat; missing lines use the script's
// target length, so a silent cut already has the final timing.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { dotLayout, dotSvg } from '../kept/shared/dotfont.ts'
import { chromiumPath } from './chrome.ts'

const FPS = 30
const here = fileURLToPath(new URL('.', import.meta.url))
const out = join(here, 'out')
mkdirSync(out, { recursive: true })
const voDir = join(here, 'vo')
const voFiles = existsSync(voDir) ? readdirSync(voDir).filter((f) => /^\d\d-[a-z]+\.(wav|m4a|mp3|aac|ogg)$/i.test(f)) : []
const vo: Record<string, number> = {}
const voPath: Record<string, string> = {}
for (const f of voFiles) {
  const name = f.replace(/\.[a-z0-9]+$/i, '')
  vo[name] = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(voDir, f)]).toString().trim())
  voPath[name] = join(voDir, f)
}
console.log(`voiceover: ${Object.keys(vo).length ? Object.entries(vo).map(([k, v]) => `${k} ${v.toFixed(1)}s`).join(', ') : 'none yet (script timings)'}`)

const story = JSON.parse(readFileSync(join(here, 'capture2', 'story.json'), 'utf8'))
const layout = dotLayout('KEPT')
const dots = { svg: dotSvg('KEPT', 4), big: dotSvg('KEPT', 22), on: layout.on, cols: layout.cols }
const browser = await chromium.launch({ executablePath: chromiumPath() })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
await page.goto(`file:///${join(here, 'video2.html').replace(/\\/g, '/')}`)
const total = (await page.evaluate(([s, d, v]) => (window as any).init(s, d, v), [story, dots, vo] as const)) as number
console.log(await page.evaluate(() => (window as any).summary()))

const stillsArg = process.argv.indexOf('--stills')
if (stillsArg > 0) {
  for (const t of process.argv[stillsArg + 1].split(',').map(Number)) {
    await page.evaluate((x) => (window as any).renderAt(x), t)
    await page.screenshot({ path: join(out, `v2-still-${t}.png`) })
  }
  console.log(`stills in ${out}`)
  await browser.close()
  process.exit(0)
}

const silent = join(out, 'kept-demo-silent.mp4')
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', silent], { stdio: ['pipe', 'inherit', 'inherit'] })
const frames = Math.ceil(total * FPS)
const started = Date.now()
for (let i = 0; i < frames; i++) {
  await page.evaluate((x) => (window as any).renderAt(x), i / FPS)
  const jpg = await page.screenshot({ type: 'jpeg', quality: 92 })
  if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r))
  if (i % 600 === 0) console.log(`frame ${i}/${frames} · ${((Date.now() - started) / 1000).toFixed(0)} s`)
}
ff.stdin.end()
await new Promise((r) => ff.on('close', r))
const at = (await page.evaluate(() => (window as any).voPlan())) as Record<string, number>
await browser.close()

const final = join(out, 'kept-demo.mp4')
const lines = Object.keys(voPath).filter((k) => at[k] !== undefined)
if (!lines.length) {
  copyFileSync(silent, final)
} else {
  // Each line starts at its chapter's start; loudness evened out so takes from different rooms match.
  const inputs = lines.flatMap((k) => ['-i', voPath[k]])
  const chains = lines.map((k, i) => `[${i + 1}:a]aresample=48000,loudnorm=I=-16:TP=-1.5:LRA=11,adelay=${Math.round(at[k] * 1000)}:all=1[a${i}]`)
  const mix = `${lines.map((_, i) => `[a${i}]`).join('')}amix=inputs=${lines.length}:normalize=0,apad[a]`
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', silent, ...inputs, '-filter_complex', [...chains, mix].join(';'), '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', final], { stdio: 'inherit' })
}
console.log(`wrote ${final} (${total.toFixed(1)} s${lines.length ? `, ${lines.length} voiceover lines` : ', silent'})`)
