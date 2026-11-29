// Voiceover mastering + word timing. Reads the recorded takes (demo/vo/*.wav, or raw/ originals),
// writes broadcast-style masters to demo/vo/master/ and word timestamps to demo/vo/words.json.
// Chain per take: rumble cut, noise reduction, trim of dead air, de-ess, gentle compression,
// low-mid clean-up, presence lift, loudness to -16 LUFS (web/podcast speech), true-peak limit.
//   node --env-file=../kept/.env prepare-vo.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const vo = join(here, 'vo')
const master = join(vo, 'master')
mkdirSync(master, { recursive: true })
const takes = readdirSync(join(vo, 'raw')).filter((f) => /^\d\d-[a-z]+\.(aac|wav|m4a|mp3|ogg)$/i.test(f))

const CHAIN = [
  'highpass=f=85',
  'afftdn=nf=-28:tn=1',
  'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.10',
  'areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.20,areverse',
  'deesser=i=0.35:m=0.5:f=0.5',
  'acompressor=threshold=-22dB:ratio=3:attack=6:release=120:makeup=3',
  'equalizer=f=250:t=q:w=1.0:g=-2.5',
  'equalizer=f=3800:t=q:w=1.4:g=2.5',
  'equalizer=f=11000:t=q:w=0.8:g=1.5',
  'loudnorm=I=-16:TP=-1.5:LRA=7',
  'aresample=48000',
].join(',')

const words: Record<string, { w: string; s: number; e: number }[]> = existsSync(join(vo, 'words.json')) ? JSON.parse(readFileSync(join(vo, 'words.json'), 'utf8')) : {}
for (const f of takes) {
  const name = f.replace(/\.[a-z0-9]+$/i, '')
  const out = join(master, `${name}.wav`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(vo, 'raw', f), '-af', CHAIN, '-ac', '1', '-c:a', 'pcm_s16le', out])
  // Word timestamps from the mastered take (so they line up with what plays).
  if (!words[name] || process.argv.includes('--retime')) {
    const res = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true', {
      method: 'POST',
      headers: { authorization: `Token ${process.env.DEEPGRAM_API_KEY}`, 'content-type': 'audio/wav' },
      body: readFileSync(out),
    })
    const j = (await res.json()) as any
    words[name] = (j.results?.channels?.[0]?.alternatives?.[0]?.words ?? []).map((x: any) => ({ w: x.punctuated_word ?? x.word, s: x.start, e: x.end }))
  }
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString())
  console.log(`${name.padEnd(12)} ${dur.toFixed(2)} s · ${words[name].length} words · "${words[name].map((x) => x.w).join(' ').slice(0, 70)}…"`)
}
writeFileSync(join(vo, 'words.json'), JSON.stringify(words, null, 1))

// Captions use the script's exact words (the transcript mishears names like "Kept" or "Dana"), timed by
// aligning them to the transcript's words: edit-distance alignment on normalised words, then gaps
// interpolated from the neighbours.
const script: Record<string, string> = {}
for (const row of readFileSync(join(here, 'SCRIPT.md'), 'utf8').split('\n')) {
  const m = /^\| `(\d\d-[a-z]+)` \|.*\| "(.+)" \|\s*$/.exec(row)
  if (m) script[m[1]] = m[2].replace(/\*/g, '')
}
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, '')
const captions: Record<string, { w: string; s: number; e: number }[]> = {}
for (const [name, dg] of Object.entries(words)) {
  const sw = (script[name] ?? dg.map((x) => x.w).join(' ')).split(/\s+/).filter(Boolean)
  const a = sw.map(norm), b = dg.map((x) => norm(x.w))
  const D = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  const at: ({ s: number; e: number } | null)[] = sw.map(() => null)
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    if (D[i][j] === D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { at[i - 1] = { s: dg[j - 1].s, e: dg[j - 1].e }; i--; j-- }
    else if (D[i][j] === D[i - 1][j] + 1) i--
    else j--
  }
  const end = dg.at(-1)?.e ?? 1
  captions[name] = sw.map((w, i) => {
    if (at[i]) return { w, ...at[i]! }
    const prev = at.slice(0, i).findLast(Boolean), next = at.slice(i + 1).find(Boolean)
    const s = prev ? prev.e : 0, e = next ? next.s : end
    return { w, s, e: Math.max(s, e) }
  })
}
writeFileSync(join(vo, 'captions.json'), JSON.stringify(captions, null, 1))
console.log(`captions: ${Object.keys(captions).length} lines, script words aligned (${Object.keys(script).length} script lines found)`)
