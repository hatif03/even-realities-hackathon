// One brain for every surface: the lens (Ask), Telegram (chat with @KeptBot) and the web. A request is
// routed by intent; the reply is plain text, and anything that would reach another person (or the team's
// Notion) becomes a card that waits for a tap.
import type { Db } from './db.ts'
import type { Desk } from './desk.ts'
import type { Jobs } from './jobs.ts'
import type { Routines } from './routines.ts'
import type { TgUser } from './tg-user.ts'
import { ask, type Answer } from './ask.ts'
import { dueText } from './cards.ts'
import { googleEmail } from './google.ts'
import { triageInbox } from './inbox.ts'
import { notionConfigured } from './notion.ts'
import { briefPanel, statusPanel } from './panels.ts'
import { sayTime } from './scheduler.ts'

export type Via = 'lens' | 'telegram'
export type Reply = { text: string; source: string; panel?: 'brief' | 'status'; cardIds: string[] }

export function createAgent(d: { db: Db; desk: Desk; jobs: Jobs; routines: Routines; tg: TgUser; tz: () => string }) {
  const ctx = () => ({ db: d.db, tz: d.tz(), google: Boolean(googleEmail(d.db)), telegram: d.tg.connected() ? d.tg.search : null })
  const reply = (text: string, source = '', cardIds: string[] = []): Reply => ({ text, source, cardIds })
  const openItems = () => d.desk.list().filter((c) => c.status === 'pending' || c.status === 'held').map((c) => c.action)
  const panelText = (p: { head: string; left: string[]; right: string[]; foot: string }) => `${p.head}\n${p.left.join('\n')}\n\n${p.right.join('\n')}\n${p.foot}`

  async function act(a: Answer, request: string, via: Via): Promise<Reply> {
    switch (a.intent) {
      case 'question':
        return reply(a.answer, a.source)
      case 'task': {
        d.jobs.enqueue('task', a.title ?? 'Task', { request, via })
        return reply(`Started: ${a.title}. ${via === 'lens' ? "Keep going; a card goes up when it's done." : "I'll message you here when it's done."}`, `JOB · ${a.title}`)
      }
      case 'routine':
        try {
          const r = d.routines.add(a.title ?? 'Routine', request, a.days ?? [], a.at ?? '')
          return reply(`${r.days.length === 7 ? 'Every day' : r.days.join(' ')} at ${sayTime(r.at)}: ${r.title}. Each run lands as a card and a Doc. Turn it off on the dashboard.`, 'ROUTINE · saved')
        } catch (err) {
          return reply((err as Error).message, 'ROUTINE')
        }
      case 'todo': {
        if (!notionConfigured(d.db)) return reply("Notion isn't connected, so there's no task list to add to.", 'NOTION')
        const task = (a.task || a.title || request).slice(0, 80)
        const id = d.desk.add(
          { kind: 'promise', head: 'ADD TASK · Notion Projects', action: task, detail: `Owner: You${a.due ? ` · ${dueText(a.due)}` : ''}\nStatus: Not started`, actions: [{ id: 'send', label: 'Add' }, { id: 'later', label: 'Later' }, { id: 'drop', label: 'Drop' }], flags: [], priority: 80 },
          { kind: 'notion.task', payload: { name: task, due: a.due ?? '' }, label: 'Adding to Notion' },
        )
        return reply(`"${task}" is ready to add to Notion${via === 'lens' ? '. Tap Add on the card.' : '.'}`, 'NOTION · Projects', [id])
      }
      case 'inbox': {
        if (!googleEmail(d.db)) return reply('Gmail is not connected.', 'GMAIL')
        const ids: string[] = []
        const n = await triageInbox(d.db, (built, ref) => ids.push(d.desk.add(built.card, built.approval, ref)))
        return reply(n ? `${n} unread email${n > 1 ? 's' : ''} need you. One card each: reply, archive or later.` : 'Inbox zero: nothing unread in Primary this week.', 'GMAIL · inbox', ids)
      }
      case 'brief':
      case 'status': {
        if (via === 'lens') return { ...reply('', ''), panel: a.intent }
        const p = a.intent === 'brief' ? await briefPanel(d.db, { tz: d.tz(), tg: d.tg, openItems: openItems() }) : await statusPanel(d.db, d.tz())
        return reply(panelText(p), a.intent.toUpperCase())
      }
      case 'jobs':
      case 'stop': {
        const live = d.jobs.list(10).filter((j) => ['queued', 'running', 'needs_input'].includes(j.status))
        if (!live.length) return reply('Nothing is running in the background.', 'JOBS')
        if (a.intent === 'stop') {
          d.jobs.cancel(live[0].id)
          return reply(`Stopped: ${live[0].title}.`, 'JOBS')
        }
        return reply(live.map((j) => `${j.title}: ${j.status === 'needs_input' ? 'needs your answer' : j.progress || `${j.steps} steps done`}`).join(' · '), `JOBS · ${live.length} running`)
      }
    }
  }

  return { ctx, act, handle: async (request: string, via: Via) => act(await ask(request, ctx()), request, via), openItems }
}
export type Agent = ReturnType<typeof createAgent>
