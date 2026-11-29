// The demo world (a fictional Acme pilot) in the connected Google account: three unread emails from the
// reserved acme.example domain, INSERTED into the inbox (nothing is sent, no real person exists), and an
// "Acme pilot" meeting with no invites. Used by `npm run demo:seed` and, on the public judge server
// (KEPT_DEMO_WORLD=1), refreshed on a timer so anyone who installs the .ehpk always finds a meeting coming
// up and mail waiting. Pairs with `npm run notion:seed` (the same story in Notion).
import type { Db } from './db.ts'
import { gfetch, googleEmail } from './google.ts'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const TAG = 'kept-demo'

const MAILS: [string, string, string][] = [
  ['Dana Ruiz <dana@acme.example>', 'DPA template for the consent review', "Hi! Legal can sign off on recording consent as soon as we have your DPA template. Could you send it over by Wednesday? Then the pilot can start on schedule."],
  ['Priya Shah <priya@acme.example>', 'Pilot kickoff: confirm the 20 reps', 'Quick one before kickoff: can you confirm the list of 20 reps for the pilot by Tuesday? I will set up their glasses on Thursday morning.'],
  ['Sam Okafor <sam@acme.example>', 'Data room is open', "As promised, the data room is open now. No action needed; I'll walk you through it on Thursday."],
]

async function mailIds(db: Db, q = 'from:acme.example') {
  const r = (await gfetch(db, `${GMAIL}?maxResults=20&q=${encodeURIComponent(q)}`)) as { messages?: { id: string }[] }
  return (r.messages ?? []).map((m) => m.id)
}
async function demoEvents(db: Db, sinceMs = 864e5) {
  const q = new URLSearchParams({ privateExtendedProperty: `${TAG}=1`, timeMin: new Date(Date.now() - sinceMs).toISOString(), singleEvents: 'true', orderBy: 'startTime' })
  return ((await gfetch(db, `${EVENTS}?${q}`)) as { items: { id: string; start: { dateTime: string }; end: { dateTime: string } }[] }).items
}
const dropEvent = (db: Db, id: string) => gfetch(db, `${EVENTS}/${id}?sendUpdates=none`, { method: 'DELETE' })

// The three emails, unread in Primary. Left alone if all three are still there unread; otherwise the old
// set goes to the trash (gmail.modify can't delete) and a fresh one is inserted.
export async function seedMail(db: Db): Promise<boolean> {
  if ((await mailIds(db, 'from:acme.example in:inbox is:unread')).length === MAILS.length) return false
  for (const id of await mailIds(db)) await gfetch(db, `${GMAIL}/${id}/trash`, { method: 'POST' })
  const me = googleEmail(db) ?? 'me'
  for (const [i, [from, subject, body]] of MAILS.entries()) {
    const date = new Date(Date.now() - (MAILS.length - i) * 7 * 60_000).toUTCString()
    const mime = [`From: ${from}`, `To: ${me}`, `Subject: ${subject}`, `Date: ${date}`, `Message-ID: <${TAG}-${i}-${Date.now()}@acme.example>`, 'Content-Type: text/plain; charset=UTF-8', '', body].join('\r\n')
    await gfetch(db, `${GMAIL}?internalDateSource=dateHeader`, { method: 'POST', body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url'), labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'] }) })
  }
  return true
}

// One "Acme pilot · Sam Okafor" meeting N minutes from now (30 min, Sam as a guest, no invites sent).
export async function seedMeeting(db: Db, minutes: number, replace = true): Promise<string> {
  if (replace) for (const e of await demoEvents(db)) await dropEvent(db, e.id)
  const start = Date.now() + minutes * 60_000
  const ev = (await gfetch(db, `${EVENTS}?sendUpdates=none`, {
    method: 'POST',
    body: JSON.stringify({
      summary: 'Acme pilot · Sam Okafor',
      description: 'Agenda: pilot scope (20 reps), recording consent, data room.',
      start: { dateTime: new Date(start).toISOString() },
      end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
      attendees: [{ email: 'sam@acme.example', displayName: 'Sam Okafor' }],
      extendedProperties: { private: { [TAG]: '1' } },
    }),
  })) as { id: string }
  return ev.id
}

export async function cleanDemo(db: Db) {
  for (const id of await mailIds(db)) await gfetch(db, `${GMAIL}/${id}/trash`, { method: 'POST' })
  for (const e of await demoEvents(db)) await dropEvent(db, e.id)
}

// Judge server: keep the world alive. A meeting is always coming up (a new one 35 min out once the last
// has started, so its brief fires ~25 min later), finished demo meetings are tidied away, and the mail is
// put back once someone has read or archived it.
export async function refreshDemo(db: Db) {
  const now = Date.now()
  const events = await demoEvents(db, 6 * 3600_000)
  for (const e of events) if (Date.parse(e.end.dateTime) < now - 3600_000) await dropEvent(db, e.id)
  if (!events.some((e) => Date.parse(e.start.dateTime) > now)) await seedMeeting(db, 35, false)
  if (await seedMail(db)) console.log('[demo] mail refreshed')
}
