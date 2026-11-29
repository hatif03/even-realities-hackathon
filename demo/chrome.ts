// A Chromium for headless rendering: KEPT_CHROMIUM, else the newest one in Playwright's cache.
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function chromiumPath() {
  if (process.env.KEPT_CHROMIUM) return process.env.KEPT_CHROMIUM
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  const dir = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1) : undefined
  const exe = dir && [join(cache, dir, 'chrome-win64', 'chrome.exe'), join(cache, dir, 'chrome-win', 'chrome.exe')].find(existsSync)
  if (!exe) throw new Error('No Chromium found: set KEPT_CHROMIUM to a chrome executable')
  return exe
}
