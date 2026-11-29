// Scheduler (PRD SC2): "Thursday at noon?" → real free/busy → conflict, next free slot, a line to say,
// and an invite payload. Time math is pure and tested; Google calls are at the bottom.
import type { Db } from './db.ts'
import { gfetch } from './google.ts'

// ── Zoned time ────────────────────────────────────────────────────────────────
// Offset of `tz` from UTC at `utcMs`, in minutes (e.g. Asia/Dubai → +240).
export function tzOffset(tz: string, utcMs: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(utcMs))
      .map((x) => [x.type, x.value]),
  )
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60_000)
}

// "2026-11-27T12:00" in `tz` → UTC ms (two passes handle DST edges).
export function zonedToUtc(local: string, tz: string): number {
  const [d, t = '00:00'] = local.split('T')
  const [y, mo, da] = d.split('-').map(Number)
  const [h, mi] = t.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, da, h, mi)
  const first = guess - tzOffset(tz, guess) * 60_000
  return guess - tzOffset(tz, first) * 60_000
}

export const localHHMM = (utcMs: number, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(utcMs))
export const localDay = (utcMs: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(new Date(utcMs))
export const localDate = (utcMs: number, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(utcMs)) // YYYY-MM-DD

// Spoken time: 12:00 → "noon", 15:40 → "3:40", 13:00 → "1 pm" (a bare "1?" is unclear said aloud).
export function sayTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  if (h === 12 && m === 0) return 'noon'
  const h12 = h % 12 || 12
  return m ? `${h12}:${String(m).padStart(2, '0')}` : `${h12} ${h < 12 ? 'am' : 'pm'}`
}

// ── Planning ──────────────────────────────────────────────────────────────────
export type Busy = { start: number; end: number; title?: string }
export type Plan = {
  free: boolean
  asked: { start: number; end: number }
  conflict?: Busy
  offer?: { start: number; end: number } // first free slot of the same length, later that working day
}

const STEP = 10 * 60_000

// The offer starts on a 10-minute boundary after the clash and ends by `dayEnd`.
export function plan(asked: { start: number; end: number }, busy: Busy[], dayEnd: number): Plan {
  const overlaps = (s: number, e: number) => busy.find((b) => b.start < e && b.end > s)
  const conflict = overlaps(asked.start, asked.end)
  if (!conflict) return { free: true, asked }
  const len = asked.end - asked.start
  let s = Math.ceil(Math.max(asked.start, conflict.end) / STEP) * STEP
  while (s + len <= dayEnd) {
    const hit = overlaps(s, s + len)
    if (!hit) return { free: false, asked, conflict, offer: { start: s, end: s + len } }
    s = Math.ceil(hit.end / STEP) * STEP
  }
  return { free: false, asked, conflict }
}

// ── The card ──────────────────────────────────────────────────────────────────
export type Strip = { day: string; from: string; to: string; busy: [string, string][]; asked?: [string, string]; offer?: [string, string] }

export function scheduleCard(p: Plan, busy: Busy[], ctx: { tz: string; who: string; email: string | null; dayStart: number; dayEnd: number; title: string }) {
  const t = (ms: number) => localHHMM(ms, ctx.tz)
  const day = localDay(p.asked.start, ctx.tz)
  const slot = p.free ? p.asked : p.offer
  const strip: Strip = {
    day,
    from: t(ctx.dayStart),
    to: t(ctx.dayEnd),
    busy: busy.filter((b) => b.end > ctx.dayStart && b.start < ctx.dayEnd).map((b) => [t(Math.max(b.start, ctx.dayStart)), t(Math.min(b.end, ctx.dayEnd))]),
    asked: [t(p.asked.start), t(p.asked.end)],
    ...(p.offer ? { offer: [t(p.offer.start), t(p.offer.end)] as [string, string] } : {}),
  }
  const action = p.free ? `${day} ${t(p.asked.start)} is free` : `Taken: ${p.conflict!.title || 'busy'} ${t(p.conflict!.start)}-${t(p.conflict!.end)}`
  const say = p.free
    ? `${day === localDay(Date.now(), ctx.tz) ? 'Today' : day} at ${sayTime(t(p.asked.start))} works.`
    : p.offer
      ? `${sayTime(t(p.asked.start))[0].toUpperCase() + sayTime(t(p.asked.start)).slice(1)}'s taken. ${sayTime(t(p.offer.start))}?`
      : `${day} is full. Another day?`
  const verb = ctx.email ? 'Invite' : 'Hold'
  const actions = slot ? [{ id: 'send', label: `${verb} ${t(slot.start)}` }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }] : [{ id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }]
  const approval = slot && {
    kind: 'calendar.insert',
    payload: { summary: ctx.title, start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString(), timeZone: ctx.tz, attendees: ctx.email ? [ctx.email] : [] },
    label: ctx.email ? `Inviting ${ctx.who.split(' ')[0] || 'them'}` : 'Holding the slot',
  }
  return { action, say, strip, actions, approval }
}

// ── Google ────────────────────────────────────────────────────────────────────
// Busy blocks with titles for one window (titles come from events; free/busy alone has none).
export async function busyBetween(db: Db, startMs: number, endMs: number): Promise<Busy[]> {
  const q = new URLSearchParams({ timeMin: new Date(startMs).toISOString(), timeMax: new Date(endMs).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' })
  const ev = (await gfetch(db, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`)) as { items: any[] }
  return ev.items
    .filter((e) => e.start?.dateTime && e.transparency !== 'transparent' && e.status !== 'cancelled')
    .map((e) => ({ start: Date.parse(e.start.dateTime), end: Date.parse(e.end.dateTime), title: String(e.summary ?? '') }))
}

// A name → one email from the wearer's contacts (and people they've emailed). Ambiguous → null.
// A person's one email address: first the guests of your meetings this week (who you are most likely
// talking about), then your contacts. In recording mode (KEPT_DEMO_PEER) contacts are never searched, so
// a name can't resolve to a real person.
export async function findEmail(db: Db, name: string): Promise<string | null> {
  if (!name.trim()) return null
  const q0 = new URLSearchParams({ timeMin: new Date(Date.now() - 864e5).toISOString(), timeMax: new Date(Date.now() + 7 * 864e5).toISOString(), singleEvents: 'true', maxResults: '50' })
  const events = (await gfetch(db, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q0}`).catch(() => ({ items: [] }))) as { items?: any[] }
  const n = name.toLowerCase()
  const guests = new Set<string>()
  for (const e of events.items ?? []) for (const a of e.attendees ?? []) if (!a.self && String(a.displayName ?? '').toLowerCase().includes(n)) guests.add(String(a.email).toLowerCase())
  if (guests.size === 1) return [...guests][0]
  if (process.env.KEPT_DEMO_PEER) return null
  const read = 'readMask=names,emailAddresses'
  const q = encodeURIComponent(name)
  const lists = await Promise.all([
    gfetch(db, `https://people.googleapis.com/v1/people:searchContacts?query=${q}&${read}`).catch(() => ({})),
    gfetch(db, `https://people.googleapis.com/v1/otherContacts:search?query=${q}&${read}`).catch(() => ({})),
  ])
  const emails = new Set<string>()
  for (const l of lists as any[]) for (const r of l.results ?? []) for (const e of r.person?.emailAddresses ?? []) emails.add(String(e.value).toLowerCase())
  return emails.size === 1 ? [...emails][0] : null
}

export async function insertEvent(db: Db, p: { summary: string; start: string; end: string; timeZone: string; attendees: string[] }) {
  const body = { summary: p.summary, start: { dateTime: p.start, timeZone: p.timeZone }, end: { dateTime: p.end, timeZone: p.timeZone }, attendees: p.attendees.map((email) => ({ email })), description: 'Scheduled with Kept.' }
  const ev = (await gfetch(db, `https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=${p.attendees.length ? 'all' : 'none'}`, { method: 'POST', body: JSON.stringify(body) })) as { id: string }
  return ev.id
}

// Detection → schedule card, using the wearer's real calendar. Null when there is no usable time.
export async function scheduleCardFor(db: Db, i: { when: string; minutes: number; who: string }, tz: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(i.when)) return null
  const start = zonedToUtc(i.when, tz)
  const end = start + (i.minutes > 0 ? i.minutes : 30) * 60_000
  const date = i.when.slice(0, 10)
  const dayStart = Math.min(zonedToUtc(`${date}T09:00`, tz), start)
  const dayEnd = Math.max(zonedToUtc(`${date}T18:00`, tz), end)
  const [busy, email] = await Promise.all([busyBetween(db, dayStart, dayEnd), findEmail(db, i.who).catch(() => null)])
  const p = plan({ start, end }, busy, dayEnd)
  const c = scheduleCard(p, busy, { tz, who: i.who, email, dayStart, dayEnd, title: i.who ? `Meeting with ${i.who}` : 'Meeting' })
  return {
    card: { kind: 'schedule' as const, head: `THEY ASKED · ${localDay(start, tz)} ${localHHMM(start, tz)}?`, action: c.action, say: c.say, strip: c.strip, actions: c.actions, flags: [], priority: 90 },
    approval: c.approval || undefined,
  }
}
