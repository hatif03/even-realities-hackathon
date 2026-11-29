// Real app screens for the video: the recording Chrome (signed in by a person, launched with
// --remote-debugging-port=9333) is driven over CDP. One tab per app at a fixed size; `snap` returns a PNG.
// Every view is chosen so only demo content shows (a search for acme.example mail, the "Acme pilot" chat,
// the Kept page in Notion), never the rest of an inbox or chat list.
import { chromium, type Browser, type Page } from 'playwright-core'

export type App = 'gmail' | 'calendar' | 'notion' | 'docs' | 'telegram' | 'bot' | 'dashboard'
type Spec = { url: string; w: number; h: number; ready?: string }

let browser: Browser | null = null
const pages = new Map<App, Page>()

export async function connect() {
  browser = await chromium.connectOverCDP('http://localhost:9333')
  return browser
}

export async function open(app: App, spec: Spec): Promise<Page> {
  const ctx = browser!.contexts()[0]
  // Reuse this app's tab from an earlier run (same origin), so runs don't pile up tabs.
  const origin = new URL(spec.url).origin
  let page = pages.get(app) ?? ctx.pages().find((p) => !p.isClosed() && p.url().startsWith(origin) && ![...pages.values()].includes(p))
  if (!page || page.isClosed()) page = await ctx.newPage()
  pages.set(app, page)
  await page.setViewportSize({ width: spec.w, height: spec.h })
  if (page.url() !== spec.url) await page.goto(spec.url, { waitUntil: 'domcontentloaded' }).catch(() => {})
  if (spec.ready) await page.waitForSelector(spec.ready, { timeout: 20_000 }).catch(() => {})
  return page
}

export const page = (app: App) => pages.get(app)!

export async function snap(app: App): Promise<Buffer> {
  const p = page(app)
  await p.bringToFront() // a background tab may not paint; the window shows each app in turn while recording
  return p.screenshot({ type: 'png', timeout: 15_000 })
}

export async function disconnect() {
  // Leave the person's Chrome (and their sign-ins) running; only drop the automation connection.
  pages.clear()
  browser = null
}
