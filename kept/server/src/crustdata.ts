// Crustdata company facts for briefs and research. Each lookup spends a credit, so results are cached
// per domain in SQLite for 30 days.
import type { Db } from './db.ts'
import { getSetting, putSetting } from './secrets.ts'

export const crustConfigured = () => Boolean(process.env.CRUSTDATA_API_KEY)
const TTL = 30 * 864e5
const FREE_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|icloud|proton|protonmail|live|aol)\./i

export const domainOf = (email: string) => {
  const d = email.split('@')[1]?.toLowerCase().trim() ?? ''
  return d && !FREE_MAIL.test(d) ? d : ''
}

// Raw enrichment JSON (trimmed), for the model to read; null when unknown.
// The name, when known, goes with the domain: a domain alone can match a regional entity (notion.so → "Notion Korea").
export async function companyFacts(db: Db, domain: string, name = ''): Promise<string | null> {
  if (!domain || !crustConfigured()) return null
  const key = `crust:${domain}`
  const cached = getSetting(db, key)
  if (cached) {
    const { at, data } = JSON.parse(cached) as { at: number; data: string | null }
    if (Date.now() - at < TTL) return data
  }
  const res = await fetch('https://api.crustdata.com/company/enrich', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CRUSTDATA_API_KEY}`, 'x-api-version': '2025-11-01', 'content-type': 'application/json' },
    body: JSON.stringify(name ? { domains: [domain], names: [name] } : { domains: [domain] }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`crustdata ${res.status}: ${(await res.text()).slice(0, 120)}`)
  const text = await res.text()
  const data = text.length > 20 ? text.slice(0, 3000) : null
  putSetting(db, key, JSON.stringify({ at: Date.now(), data }))
  return data
}
