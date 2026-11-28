// Crustdata company facts for briefs and research. Each lookup spends a credit, so results are cached
// per domain in SQLite for 30 days.
import type { Db } from './db.ts'
import { getSetting, putSetting } from './secrets.ts'

export const crustConfigured = () => Boolean(process.env.CRUSTDATA_API_KEY)
const TTL = 30 * 864e5
const FREE_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|icloud|proton|protonmail|live|aol)\./i
const FIELDS = ['basic_info', 'headcount.total', 'headcount.growth_percent', 'funding.total_investment_usd', 'funding.last_round_type', 'funding.last_round_amount_usd', 'funding.last_fundraise_date', 'funding.investors', 'revenue.estimated.lower_bound_usd', 'revenue.estimated.upper_bound_usd']

export const domainOf = (email: string) => {
  const d = email.split('@')[1]?.toLowerCase().trim() ?? ''
  return d && !FREE_MAIL.test(d) && !/\.(example|test|invalid|localhost)$/.test(d) ? d : '' // reserved test domains have no company
}

type Company = { basic_info?: any; headcount?: any; funding?: any; revenue?: any }
async function enrich(by: { domains: string[] } | { names: string[] }): Promise<Company[]> {
  const res = await fetch('https://api.crustdata.com/company/enrich', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CRUSTDATA_API_KEY}`, 'x-api-version': '2025-11-01', 'content-type': 'application/json' },
    body: JSON.stringify({ ...by, fields: FIELDS }), // one identifier type per call (the API refuses two)
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`crustdata ${res.status}: ${(await res.text()).slice(0, 120)}`)
  const j = (await res.json()) as { matches?: { company_data?: Company }[] }[]
  return (j[0]?.matches ?? []).map((m) => m.company_data ?? {}).filter((c) => c.basic_info?.name)
}

const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${Math.round(n / 1e6)}M` : `$${Math.round(n / 1e3)}K`)

// One compact line of facts, in the order a brief wants them. Exported for the self-check.
export function factLine(c: Company): string {
  const b = c.basic_info ?? {}
  const h = c.headcount ?? {}
  const f = c.funding ?? {}
  const r = c.revenue?.estimated ?? {}
  const yoy = typeof h.growth_percent?.yoy === 'number' ? ` (${h.growth_percent.yoy >= 0 ? '+' : ''}${Math.round(h.growth_percent.yoy)}% YoY)` : ''
  return [
    `${b.name} (${b.primary_domain ?? ''})`,
    b.company_type,
    b.year_founded && `founded ${b.year_founded}`,
    h.total ? `${h.total.toLocaleString('en-US')} staff${yoy}` : b.employee_count_range && `${b.employee_count_range} staff`,
    f.total_investment_usd && `raised ${usd(f.total_investment_usd)} total`,
    f.last_round_type && `last round ${String(f.last_round_type).replace(/_/g, ' ')}${f.last_round_amount_usd ? ` ${usd(f.last_round_amount_usd)}` : ''}${f.last_fundraise_date ? ` (${String(f.last_fundraise_date).slice(0, 7)})` : ''}`,
    r.lower_bound_usd && r.upper_bound_usd && `est. revenue ${usd(r.lower_bound_usd)}–${usd(r.upper_bound_usd)}`,
    Array.isArray(f.investors) && f.investors.length && `investors incl. ${f.investors.slice(0, 5).join(', ')}`,
    b.description && `about: ${String(b.description).slice(0, 240)}`,
  ].filter(Boolean).join(' · ')
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const root = (d = '') => d.replace(/^www\./, '').split('.')[0]

// Facts about the company at `domain`, or null when unknown. A domain can match a regional entity
// (notion.so → "Notion Korea"); when it doesn't match the expected name, the name is looked up too and
// the match sharing the domain's root wins.
export async function companyFacts(db: Db, domain: string, name = ''): Promise<string | null> {
  if (!domain || !crustConfigured()) return null
  const key = `crust2:${domain}`
  const cached = getSetting(db, key)
  if (cached) {
    const { at, data } = JSON.parse(cached) as { at: number; data: string | null }
    if (Date.now() - at < TTL) return data
  }
  let best = (await enrich({ domains: [domain] }))[0]
  if (name && norm(best?.basic_info?.name ?? '') !== norm(name)) {
    const byName = await enrich({ names: [name] })
    const same = (c: Company) => root(c.basic_info?.primary_domain) === root(domain)
    best = byName.find((c) => same(c) && norm(c.basic_info.name) === norm(name)) ?? byName.find(same) ?? best
  }
  const data = best ? factLine(best) : null
  putSetting(db, key, JSON.stringify({ at: Date.now(), data }))
  return data
}
