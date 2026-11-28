// `npm run demo:seed [-- --meeting-in=12]`: demo data for recording and scenario runs, in the wearer's own
// Google account. Three unread emails from the reserved acme.example domain are INSERTED into the inbox
// (nothing is sent, no real person exists), and an "Acme pilot" meeting is added N minutes from now with
// no invite emails. `--clean` removes both. Pairs with `npm run notion:seed` (the same Acme story).
import { openDb } from './db.ts'
import { gfetch, googleEmail } from './google.ts'

const db = openDb(process.env.DATABASE_PATH ?? './data/kept.db')
if (!googleEmail(db)) throw new Error('Connect Google on the dashboard first.')
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}`))
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const TAG = 'kept-demo'

const MAILS: [string, string, string][] = [
  ['Dana Ruiz <dana@acme.example>', 'DPA template for the consent review', "Hi! Legal can sign off on recording consent as soon as we have your DPA template. Could you send it over by Wednesday? Then the pilot can start on schedule."],
  ['Priya Shah <priya@acme.example>', 'Pilot kickoff: confirm the 20 reps', 'Quick one before kickoff: can you confirm the list of 20 reps for the pilot by Tuesday? I will set up their glasses on Thursday morning.'],
  ['Sam Okafor <sam@acme.example>', 'Data room is open', "As promised, the data room is open now. No action needed; I'll walk you through it on Thursday."],
]

async function demoMailIds(q = 'from:acme.example') {
  const r = (await gfetch(db, `${GMAIL}?maxResults=20&q=${encodeURIComponent(q)}`)) as { messages?: { id: string }[] }
  return (r.messages ?? []).map((m) => m.id)
}
async function demoEventIds() {
  const q = new URLSearchParams({ privateExtendedProperty: `${TAG}=1`, timeMin: new Date(Date.now() - 864e5).toISOString(), singleEvents: 'true' })
  const r = (await gfetch(db, `${EVENTS}?${q}`)) as { items: { id: string }[] }
  return r.items.map((e) => e.id)
}

if (arg('clean')) {
  for (const id of await demoMailIds()) await gfetch(db, `${GMAIL}/${id}/trash`, { method: 'POST' }) // trash: gmail.modify can't delete
  for (const id of await demoEventIds()) await gfetch(db, `${EVENTS}/${id}?sendUpdates=none`, { method: 'DELETE' })
  console.log('Removed the demo emails and meetings.')
  process.exit(0)
}

// Emails: inserted (as if received), unread, in Primary. Skipped if all are still there unread; otherwise
// the old set goes to the trash and a fresh one is inserted (a scenario run archives some).
if ((await demoMailIds('from:acme.example in:inbox is:unread')).length === MAILS.length) console.log('Demo emails already in the inbox.')
else {
  for (const id of await demoMailIds()) await gfetch(db, `${GMAIL}/${id}/trash`, { method: 'POST' })
  const me = googleEmail(db)!
  for (const [i, [from, subject, body]] of MAILS.entries()) {
    const date = new Date(Date.now() - (MAILS.length - i) * 7 * 60_000).toUTCString()
    const mime = [`From: ${from}`, `To: ${me}`, `Subject: ${subject}`, `Date: ${date}`, `Message-ID: <${TAG}-${i}-${Date.now()}@acme.example>`, 'Content-Type: text/plain; charset=UTF-8', '', body].join('\r\n')
    await gfetch(db, `${GMAIL}?internalDateSource=dateHeader`, { method: 'POST', body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url'), labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'] }) })
  }
  console.log(`Inserted ${MAILS.length} unread demo emails from acme.example.`)
}

// The meeting: N minutes out, 30 minutes long, Sam as a guest, no invites sent.
const mins = Number(arg('meeting-in')?.split('=')[1] ?? 12)
for (const id of await demoEventIds()) await gfetch(db, `${EVENTS}/${id}?sendUpdates=none`, { method: 'DELETE' })
const start = Date.now() + mins * 60_000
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
console.log(`Added "Acme pilot · Sam Okafor" in ${mins} min (no invites sent): ${ev.id}`)
