// `npm run notion:seed`: after you share ONE page with the Kept integration, this builds the demo
// workspace under it: a "Projects" database (Name, Status, Owner, Due, Note) with PM-style rows, and two
// notes pages. Idempotent: anything that already exists is left alone.
import { notionApi, notionSearch } from './notion.ts'

const txt = (content: string) => [{ type: 'text', text: { content } }]
const para = (content: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: txt(content) } })
const bullet = (content: string) => ({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: txt(content) } })
const heading = (content: string) => ({ object: 'block', type: 'heading_2', heading_2: { rich_text: txt(content) } })
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10)

const ROWS: [string, string, string, number, string][] = [
  ['Pilot with 20 sales reps', 'In progress', 'Priya', 6, 'Kickoff booked; waiting on recording-consent sign-off'],
  ['Recording consent review', 'Blocked', 'Dana (Legal)', 3, 'Blocked: needs the DPA template from Acme'],
  ['Ring gesture QA on G2', 'Blocked', 'Sam', 4, 'Blocked: waiting for G2 + R1 hardware'],
  ['Investor update — November', 'In progress', 'You', 2, 'Numbers from the sales sheet; send by Tuesday'],
  ['Telegram approvals flow', 'Done', 'Sam', -2, 'Shipped; popup + 5 s undo'],
  ['Calendar invite polish', 'Done', 'Priya', -1, 'Clash line and next free slot'],
  ['Pricing page', 'Not started', 'Priya', 10, 'Pro $15 / Team $30 draft'],
]

async function main() {
  const shared = (await notionSearch('', 20)).filter((h) => h.object === 'page')
  if (!shared.length) {
    console.log('No page is shared with the Kept integration yet. In Notion: create a page called "Kept", then ••• → Connections → add "Kept". Run this again.')
    process.exit(1)
  }
  const root = shared.find((p) => /^kept$/i.test(p.title)) ?? shared[0]
  console.log(`Using "${root.title}" as the parent page.`)

  const existing = await notionApi('search', { query: 'Projects', filter: { property: 'object', value: 'database' } })
  let dbId = existing.results.find((d: any) => d.title?.[0]?.plain_text === 'Projects')?.id as string | undefined
  if (!dbId) {
    const db = await notionApi('databases', {
      parent: { type: 'page_id', page_id: root.id },
      title: txt('Projects'),
      properties: {
        Name: { title: {} },
        Status: { select: { options: [{ name: 'Not started', color: 'gray' }, { name: 'In progress', color: 'blue' }, { name: 'Blocked', color: 'red' }, { name: 'Done', color: 'green' }] } },
        Owner: { rich_text: {} },
        Due: { date: {} },
        Note: { rich_text: {} },
      },
    })
    dbId = db.id as string
    for (const [name, status, owner, due, note] of ROWS) {
      await notionApi('pages', { parent: { database_id: dbId }, properties: { Name: { title: txt(name) }, Status: { select: { name: status } }, Owner: { rich_text: txt(owner) }, Due: { date: { start: day(due) } }, Note: { rich_text: txt(note) } } })
    }
    console.log(`Created the Projects database with ${ROWS.length} rows.`)
  } else console.log('Projects database already exists.')

  const pages: [string, object[]][] = [
    ['Acme pilot — meeting notes', [
      heading('24 Nov · Coffee with Sam Okafor (Acme)'),
      bullet('Acme is raising a $4M seed, closing mid-December; wants a lead by 5 Dec.'),
      bullet('Sam will send the data room by Friday.'),
      bullet('We send the one-pager and the pilot plan; intro Sam to Priya for the sales pilot.'),
      heading('Decisions'),
      bullet('Pilot starts with 20 reps once recording consent is signed off.'),
      bullet('Success metric: follow-ups sent within 24 h rises from ~55% to 90%.'),
    ]],
    ['Q1 product priorities', [
      para('Theme: follow-through, not note-taking.'),
      bullet('1. Owed-to-me nudges from Gmail and Telegram.'),
      bullet('2. Meeting brief on the lens 10 minutes before each event.'),
      bullet('3. Slack connector once the Marketplace review is planned.'),
      bullet('Risks: Google CASA review for public launch; G2 hardware availability for QA.'),
    ]],
  ]
  for (const [title, children] of pages) {
    const found = (await notionSearch(title, 5)).some((h) => h.title === title)
    if (found) {
      console.log(`"${title}" already exists.`)
      continue
    }
    await notionApi('pages', { parent: { page_id: root.id }, properties: { title: { title: txt(title) } }, children })
    console.log(`Created "${title}".`)
  }
  console.log(`NOTION_PROJECTS_DB=${dbId}`)
}

await main()
