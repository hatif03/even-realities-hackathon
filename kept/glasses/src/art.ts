// Dot-matrix art → PNG bytes for updateImageRawData (the SDK converts to 4-bit greyscale; black is off).
import { DOT_RADIUS, dotLayout } from '../../shared/dotfont.ts'
import { isStrip, stripGeometry, type Art } from './layouts.ts'

const GREY = ['#000', '#444', '#777', '#aaa', '#fff'] // tone 0–4, matching text brightness

export async function artPng(art: Art, w: number, h: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  if (!g) throw new Error('2d canvas unavailable')
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
  if (isStrip(art)) {
    const s = stripGeometry(art.strip, w)
    const mid = Math.floor(h / 2)
    g.fillStyle = GREY[1]
    g.fillRect(0, mid, w, 1) // the day
    for (const t of s.ticks) g.fillRect(t, h - 3, 2, 3) // hours
    g.fillStyle = GREY[3]
    for (const [a, b] of s.busy) g.fillRect(a, mid - 6, b - a, 12) // taken
    if (s.asked) {
      g.strokeStyle = GREY[4]
      g.strokeRect(s.asked[0] + 0.5, 2.5, s.asked[1] - s.asked[0] - 1, h - 5) // what they asked for
    }
    if (s.offer) {
      g.fillStyle = GREY[4]
      g.fillRect(s.offer[0], 1, s.offer[1] - s.offer[0], h - 2) // the slot Kept offers
    }
    return png(canvas)
  }
  const { cols, rows, on } = dotLayout(art.dots)
  const p = art.pitch
  const ox = art.align === 'center' ? Math.floor((w - cols * p) / 2) : 0
  const oy = Math.floor((h - rows * p) / 2)
  g.fillStyle = GREY[art.tone ?? 4]
  for (const [x, y] of on) {
    g.beginPath()
    g.arc(ox + (x + 0.5) * p, oy + (y + 0.5) * p, p * DOT_RADIUS, 0, Math.PI * 2)
    g.fill()
  }
  return png(canvas)
}

async function png(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('toBlob failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}
