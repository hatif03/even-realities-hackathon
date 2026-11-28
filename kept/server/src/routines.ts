// Routines (after OpenBot's): standing instructions that fire on their own, so Kept acts before you ask.
// - The meeting brief: about 10 minutes before each calendar event, a brief card on the lens (and the
//   brief itself on Telegram when the glasses are off). One per event, ever.
// - Spoken routines: "every Friday at 4 pm, draft my weekly update" → at that time a background job runs
//   the instruction; its result lands like any job (card, Doc in /Kept, Telegram).
// OpenBot's limits: at most 20 switched on; ten failures in a row switch one off.
import { randomUUID } from 'node:crypto'
import type { Db } from './db.ts'
import { localDate, localDay, localHHMM } from './scheduler.ts'
import { getSetting, putSetting } from './secrets.ts'
import { googleEmail } from './google.ts'
import { nextEvent } from './panels.ts'

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export type Routine = { id: string; title: string; request: string; days: string[]; at: string; enabled: boolean; failures: number; lastRun: number }
type Event = NonNullable<Awaited<ReturnType<typeof nextEvent>>>
const MAX_ON = 20
const MAX_FAILURES = 10
const BRIEF_LEAD_MS = 11 * 60_000

// Due: today is one of its days, its time has passed, and it hasn't run today. A server that was down at
// 16:00 catches up when it's back, the same day only.
export const due = (r: Routine, now: number, tz: string) =>
  r.enabled && r.days.includes(localDay(now, tz)) && localHHMM(now, tz) >= r.at && localDate(r.lastRun, tz) !== localDate(now, tz)

export function createRoutines(db: Db, deps: { tz: () => string; enqueue: (title: string, input: object) => string; brief: (ev: Event) => void; tickMs?: number }) {
  db.exec(`CREATE TABLE IF NOT EXISTS routines (id TEXT PRIMARY KEY, title TEXT NOT NULL, request TEXT NOT NULL, days TEXT NOT NULL, at TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, failures INTEGER NOT NULL DEFAULT 0, last_run INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`)
  const list = (): Routine[] =>
    (db.prepare('SELECT * FROM routines ORDER BY created_at').all() as any[]).map((r) => ({ id: r.id, title: r.title, request: r.request, days: r.days.split(','), at: r.at, enabled: Boolean(r.enabled), failures: r.failures, lastRun: r.last_run }))

  function add(title: string, request: string, days: string[], at: string, now = Date.now()): Routine {
    const d = DAYS.filter((x) => days.includes(x))
    if (!d.length || !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error('Say which days and what time, e.g. "every Friday at 4 pm".')
    if (list().filter((r) => r.enabled).length >= MAX_ON) throw new Error(`You already have ${MAX_ON} routines on. Turn one off on the dashboard first.`)
    const tz = deps.tz()
    // Created after today's time has passed: the first run is the next matching day, not right now.
    const lastRun = d.includes(localDay(now, tz)) && localHHMM(now, tz) >= at ? now : 0
    const id = randomUUID()
    db.prepare('INSERT INTO routines (id, title, request, days, at, last_run, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, title, request, d.join(','), at, lastRun, now)
    return list().find((r) => r.id === id)!
  }
  const toggle = (id: string, on: boolean) => db.prepare('UPDATE routines SET enabled = ?, failures = 0 WHERE id = ?').run(on ? 1 : 0, id).changes === 1
  const remove = (id: string) => db.prepare('DELETE FROM routines WHERE id = ?').run(id).changes === 1

  // A routine's job finished: reset its failure count, or count one and switch it off at ten.
  function outcome(id: string, ok: boolean) {
    db.prepare(ok ? 'UPDATE routines SET failures = 0 WHERE id = ?' : 'UPDATE routines SET failures = failures + 1 WHERE id = ?').run(id)
    if (!ok) db.prepare('UPDATE routines SET enabled = 0 WHERE id = ? AND failures >= ?').run(id, MAX_FAILURES)
  }

  async function tick(now = Date.now()) {
    const tz = deps.tz()
    for (const r of list()) {
      if (!due(r, now, tz)) continue
      db.prepare('UPDATE routines SET last_run = ? WHERE id = ?').run(now, r.id) // claimed before it runs: a crash never runs it twice
      deps.enqueue(r.title, { request: r.request, routineId: r.id })
      console.log(`[routines] fired: ${r.title}`)
    }
    if (getSetting(db, 'routine.brief') === 'off' || !googleEmail(db)) return
    const ev = await nextEvent(db, BRIEF_LEAD_MS)
    if (!ev || getSetting(db, `brief.sent.${ev.id}`)) return
    putSetting(db, `brief.sent.${ev.id}`, String(now))
    deps.brief(ev)
  }

  const timer = setInterval(() => void tick().catch((err) => console.warn('[routines] tick failed:', (err as Error).message)), deps.tickMs ?? 60_000)
  timer.unref()
  return { add, list, toggle, remove, outcome, tick, stop: () => clearInterval(timer) }
}
export type Routines = ReturnType<typeof createRoutines>
