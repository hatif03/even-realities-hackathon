// Renders demo/video2.html (lens + real app screens, from capture2/) and mixes in the voiceover.
//   node render2.ts                     → out/kept-demo.mp4 (voiceover from demo/vo/ if present)
//   node render2.ts --stills 20,40      → out/v2-still-<t>.png
// Voiceover: one file per line of SCRIPT.md in demo/vo/ (00-hook.m4a, 01-brief.wav, …; any of
// wav/m4a/mp3/aac/ogg). Each chapter lasts as long as its line plus a beat; missing lines use the script's
// target length, so a silent cut already has the final timing.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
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
// Mastered takes (prepare-vo.ts) when present; otherwise the takes as recorded.
const voDir = existsSync(join(here, 'vo', 'master')) ? join(here, 'vo', 'master') : join(here, 'vo')
const capsFile = join(here, 'vo', 'captions.json')
const caps = existsSync(capsFile) ? JSON.parse(readFileSync(capsFile, 'utf8')) : {}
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
const total = (await page.evaluate(([s, d, v, c]) => (window as any).init(s, d, v, c), [story, dots, vo, caps] as const)) as number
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
if (!process.argv.includes('--audio-only')) {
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
}
const at = (await page.evaluate(() => (window as any).voPlan())) as Record<string, number>
const cuts = (await page.evaluate(() => (window as any).cuts())) as number[]
await browser.close()

// ── Audio: voice track, an original ambient bed ducked under the voice, soft transitions, limiter ──
const final = join(out, 'kept-demo.mp4')
const voiceOnly = join(out, 'kept-demo-voice-only.mp4')
const tmp = join(out, 'audio')
mkdirSync(tmp, { recursive: true })
const run = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })
const lines = Object.keys(voPath).filter((k) => at[k] !== undefined)
if (!lines.length) {
  copyFileSync(silent, final)
} else {
  // 1. Voice track: every line at its section's start.
  run(['-f', 'lavfi', '-t', String(total), '-i', 'anullsrc=r=48000:cl=mono', ...lines.flatMap((k) => ['-i', voPath[k]]), '-filter_complex',
    [...lines.map((k, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(at[k] * 1000)}:all=1[v${i}]`), `[0:a]${lines.map((_, i) => `[v${i}]`).join('')}amix=inputs=${lines.length + 1}:normalize=0:duration=first[vo]`].join(';'),
    '-map', '[vo]', '-c:a', 'pcm_s16le', join(tmp, 'voice.wav')])
  // 2. Music: four soft chords (C maj7, A min7, F maj7, G6sus), sine voices with a slow shimmer, cross-faded
  //    into a bed as long as the film, low-passed and given some room. Written here, so nothing is licensed.
  const CHORDS = [[130.81, 164.81, 196.0, 246.94], [110.0, 164.81, 196.0, 261.63], [87.31, 130.81, 164.81, 220.0], [98.0, 146.83, 220.0, 329.63]]
  CHORDS.forEach((notes, i) => {
    const expr = notes.map((f, j) => `${j === 0 ? 0.05 : 0.07}*sin(2*PI*${f}*t)+0.035*sin(2*PI*${(f * 1.004).toFixed(3)}*t)*(0.6+0.4*sin(2*PI*0.11*t))+0.012*sin(2*PI*${f * 2}*t)*(0.5+0.5*sin(2*PI*0.07*t+${j}))`).join('+')
    run(['-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=48000:d=10`, '-af', 'afade=t=in:d=2.5,afade=t=out:st=7:d=3,lowpass=f=1600', join(tmp, `chord${i}.wav`)])
  })
  const n = Math.ceil(total / 8) + 1
  const seq = Array.from({ length: n }, (_, i) => join(tmp, `chord${i % 4}.wav`))
  const xf = seq.slice(1).map((_, i) => `${i === 0 ? '[0:a]' : `[x${i}]`}[${i + 1}:a]acrossfade=d=2:c1=tri:c2=tri[x${i + 1}]`).join(';')
  run([...seq.flatMap((f) => ['-i', f]), '-filter_complex', `${xf};[x${n - 1}]aecho=0.8:0.75:90|170:0.22|0.14,afade=t=in:d=3,afade=t=out:st=${(total - 4).toFixed(2)}:d=4,atrim=0:${total.toFixed(2)},loudnorm=I=-27:TP=-6:LRA=5[m]`, '-map', '[m]', '-ar', '48000', join(tmp, 'bed.wav')])
  // 3. Transitions: a soft filtered swoosh just before each new section.
  const whoosh = join(tmp, 'whoosh.wav')
  run(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:d=0.9:a=0.6', '-af', 'highpass=f=350,lowpass=f=2600,afade=t=in:d=0.45:curve=exp,afade=t=out:st=0.45:d=0.45,volume=0.22', '-ar', '48000', whoosh])
  const sfxAt = cuts.map((c) => Math.max(0, c - 0.4))
  run(['-f', 'lavfi', '-t', String(total), '-i', 'anullsrc=r=48000:cl=mono', ...sfxAt.flatMap(() => ['-i', whoosh]), '-filter_complex',
    [...sfxAt.map((t, i) => `[${i + 1}:a]adelay=${Math.round(t * 1000)}:all=1[w${i}]`), `[0:a]${sfxAt.map((_, i) => `[w${i}]`).join('')}amix=inputs=${sfxAt.length + 1}:normalize=0:duration=first[s]`].join(';'),
    '-map', '[s]', join(tmp, 'sfx.wav')])
  // 4. The mix: music ducks ~10 dB whenever you speak; a limiter keeps peaks under -1 dBTP.
  run(['-i', join(tmp, 'voice.wav'), '-i', join(tmp, 'bed.wav'), '-i', join(tmp, 'sfx.wav'), '-filter_complex',
    '[0:a]asplit=2[vo][key];[1:a][key]sidechaincompress=threshold=0.015:ratio=8:attack=20:release=450:makeup=1[bed];[vo][bed][2:a]amix=inputs=3:normalize=0,alimiter=limit=0.89:level=false,aformat=channel_layouts=stereo[a]',
    '-map', '[a]', '-ar', '48000', join(tmp, 'mix.wav')])
  // 5. Master: two-pass loudness to -16 LUFS integrated, -1.5 dBTP (a measured, linear gain keeps the balance).
  const master = (src: string, dst: string) => {
    const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', src, '-af', 'aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
    const m = JSON.parse(err.slice(err.lastIndexOf('{'), err.lastIndexOf('}') + 1))
    run(['-i', src, '-af', `aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`, dst])
  }
  master(join(tmp, 'mix.wav'), join(tmp, 'mix-master.wav'))
  master(join(tmp, 'voice.wav'), join(tmp, 'voice-master.wav'))
  run(['-i', silent, '-i', join(tmp, 'mix-master.wav'), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', final])
  run(['-i', silent, '-i', join(tmp, 'voice-master.wav'), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', voiceOnly])
}
console.log(`wrote ${final} (${total.toFixed(1)} s${lines.length ? `, ${lines.length} voiceover lines, music bed` : ', silent'})`)
