import { getTextWidth, measureTextWrap, pxTruncate } from '@evenrealities/pretext'

// Text geometry of the G2 firmware (LVGL): 27 px lines; we use 4 px padding and no border.
export const LINE = 27
export const PAD = 4
export const W = 576
export const H = 288
export const INNER = W - 2 * PAD

export const lines = (text: string, width = INNER) => measureTextWrap(text, width).lineCount
export const width = (text: string) => getTextWidth(text)

// Shortest cut that wraps into `max` lines, ending with an ellipsis (the firmware font has U+2026).
export function fit(text: string, max: number, width = INNER): string {
  if (lines(text, width) <= max) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (lines(text.slice(0, mid).trimEnd() + '…', width) <= max) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo).trimEnd() + '…'
}

// One line, by pixel budget.
export const fitOne = (text: string, px = INNER) => (width(text) <= px ? text : pxTruncate(text, px))

// List items: the simulator caps them at 63 bytes (UTF-8), so "→" and "√" count as 3 each.
export function capBytes(text: string, max = 63): string {
  const enc = new TextEncoder()
  if (enc.encode(text).length <= max) return text
  let out = text
  while (enc.encode(out + '…').length > max) out = out.slice(0, -1)
  return out.trimEnd() + '…'
}
