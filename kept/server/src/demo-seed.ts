// `npm run demo:seed [-- --meeting-in=12 | --clean]`: the demo world (see demo.ts) in the connected Google
// account: three unread acme.example emails (inserted, never sent) and an "Acme pilot" meeting with no invites.
import { openDb } from './db.ts'
import { googleEmail } from './google.ts'
import { cleanDemo, seedMail, seedMeeting } from './demo.ts'

const db = openDb(process.env.DATABASE_PATH ?? './data/kept.db')
if (!googleEmail(db)) throw new Error('Connect Google on the dashboard first.')
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}`))

if (arg('clean')) {
  await cleanDemo(db)
  console.log('Removed the demo emails and meetings.')
} else {
  console.log((await seedMail(db)) ? 'Inserted 3 unread demo emails from acme.example.' : 'Demo emails already in the inbox.')
  const mins = Number(arg('meeting-in')?.split('=')[1] ?? 12)
  console.log(`Added "Acme pilot · Sam Okafor" in ${mins} min (no invites sent): ${await seedMeeting(db, mins)}`)
}
