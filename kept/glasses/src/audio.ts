// Audio helpers (PRD §5.5): level meter, Mark-only ring buffer, binary frames. PCM is s16le 16 kHz mono.

const GLYPHS = '▁▂▃▅▇'

// dBFS of one frame mapped onto five glyphs (-60 dB … 0 dB).
export function levelGlyph(pcm: Uint8Array): string {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const n = pcm.byteLength >> 1
  if (!n) return GLYPHS[0]
  let sum = 0
  for (let i = 0; i < n; i++) {
    const s = view.getInt16(i * 2, true)
    sum += s * s
  }
  const db = 20 * Math.log10(Math.sqrt(sum / n) / 32768 + 1e-9)
  return GLYPHS[Math.max(0, Math.min(4, Math.round(((db + 60) / 60) * 4)))]
}

// Last 30 s at 100 ms per frame. Lives in RAM only; never persisted.
export function ring(max = 300) {
  let frames: Uint8Array[] = []
  return {
    push(f: Uint8Array) {
      frames.push(f.slice())
      if (frames.length > max) frames.shift()
    },
    drain(): Uint8Array {
      const out = new Uint8Array(frames.reduce((n, f) => n + f.length, 0))
      let o = 0
      for (const f of frames) {
        out.set(f, o)
        o += f.length
      }
      frames = []
      return out
    },
    get size() {
      return frames.length
    },
  }
}

export const frame = (header: number[], pcm: Uint8Array) => {
  const out = new Uint8Array(header.length + pcm.length)
  out.set(header)
  out.set(pcm, header.length)
  return out
}
