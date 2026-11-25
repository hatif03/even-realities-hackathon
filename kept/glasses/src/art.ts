// Dot-matrix art → PNG bytes for updateImageRawData (the SDK converts to 4-bit greyscale; black is off).
import { DOT_RADIUS, dotLayout } from '../../shared/dotfont.ts'
import type { Art } from './layouts.ts'

const GREY = ['#000', '#444', '#777', '#aaa', '#fff'] // tone 0–4, matching text brightness

export async function artPng(art: Art, w: number, h: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  if (!g) throw new Error('2d canvas unavailable')
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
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
  const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('toBlob failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}
