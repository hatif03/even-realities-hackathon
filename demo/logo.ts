// Kept's logo: the dot-matrix K from the lens font, with one green "kept" dot, on near-black.
//   node logo.ts → docs/media/logo.png (1024), logo-512.png, logo-round.png (circle-safe), logo-wordmark.png
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { dotLayout } from '../kept/shared/dotfont.ts'
import { chromiumPath } from './chrome.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const media = join(here, '..', 'docs', 'media')
const GREEN = '#6dff86'

function mark(size: number, round = false) {
  const k = dotLayout('K')
  const pitch = size * (round ? 0.09 : 0.1)
  const w = k.cols * pitch, h = 7 * pitch
  const x0 = (size - w) / 2 - pitch * 0.35, y0 = (size - h) / 2
  const r = pitch * 0.34
  const dots = k.on.map(([x, y]) => `<circle cx="${x0 + (x + 0.5) * pitch}" cy="${y0 + (y + 0.5) * pitch}" r="${r}" fill="#f3f3f1"/>`).join('')
  // The kept dot: bottom right of the K, a little apart, glowing.
  const gx = x0 + (k.cols + 0.9) * pitch, gy = y0 + 6.5 * pitch
  const green = `<circle cx="${gx}" cy="${gy}" r="${r * 1.15}" fill="${GREEN}" filter="url(#g)"/>`
  const bg = round ? `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#0b0b0a"/>` : `<rect width="${size}" height="${size}" rx="${size * 0.22}" fill="#0b0b0a"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><defs><filter id="g" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="${r * 0.6}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${bg}${dots}${green}</svg>`
}

function wordmark() {
  const w = dotLayout('KEPT')
  const pitch = 36, pad = 120
  const W = w.cols * pitch + pad * 2 + pitch * 2, H = 7 * pitch + pad * 2
  const dots = w.on.map(([x, y]) => `<circle cx="${pad + (x + 0.5) * pitch}" cy="${pad + (y + 0.5) * pitch}" r="${pitch * 0.32}" fill="#f3f3f1"/>`).join('')
  const g = `<circle cx="${pad + (w.cols + 0.9) * pitch}" cy="${pad + 6.5 * pitch}" r="${pitch * 0.38}" fill="${GREEN}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#0b0b0a"/>${dots}${g}</svg>`
}

const browser = await chromium.launch({ executablePath: chromiumPath() })
const page = await browser.newPage()
const shot = async (svg: string, w: number, h: number, file: string, transparent = false) => {
  await page.setViewportSize({ width: w, height: h })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)
  await page.screenshot({ path: join(media, file), omitBackground: transparent })
}
await shot(mark(1024), 1024, 1024, 'logo.png', true)
await shot(mark(512), 512, 512, 'logo-512.png', true)
await shot(mark(1024, true), 1024, 1024, 'logo-round.png', true)
const wm = wordmark()
const [ww, wh] = [/width="(\d+)"/.exec(wm)![1], /height="(\d+)"/.exec(wm)![1]].map(Number)
await shot(wm, ww, wh, 'logo-wordmark.png')
await browser.close()
console.log('wrote docs/media/logo.png, logo-512.png, logo-round.png, logo-wordmark.png')
