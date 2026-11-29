// Detection → Desk card (+ approval when there is something to send). Pure, so it is tested directly.
// Until the resolver and the Telegram/Gmail adapters land, sends go to the dev.log adapter.
import type { Detected } from './detector.ts'
import type { NewApproval, NewCard } from './desk.ts'

const SEND = { id: 'send', label: 'Send' }
const EDIT = { id: 'edit', label: 'Edit by voice' }
const LATER = { id: 'later', label: 'Later' }
const DROP = { id: 'drop', label: 'Drop' }
const CHANNEL = { telegram: 'Telegram', email: 'Email', calendar: 'Calendar', none: 'Message' } as const

export const AUTO_CONFIDENCE = 0.8 // below this, nothing interrupts the wearer (PRD TR-1)

// The model sometimes gives a date ("2026-12-04") rather than words ("by Friday"); the lens shows a day.
export const dueText = (d: string) =>
  /\d{4}-\d{2}-\d{2}/.test(d) ? `by ${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${/\d{4}-\d{2}-\d{2}/.exec(d)![0]}T00:00:00Z`))}` : d

export function cardFor(i: Detected): { card: NewCard; approval?: NewApproval } {
  const to = i.who || 'them'
  const first = i.who.split(' ')[0] || 'them'
  const due = i.due ? ` · ${dueText(i.due)}` : ''
  if (i.kind === 'schedule_request')
    return { card: { kind: 'schedule', head: `THEY ASKED${due}`, action: i.action, detail: `"${i.quote}"`, actions: [LATER, DROP], flags: [], priority: 90 } }
  if (i.kind === 'their_promise')
    return { card: { kind: 'promise', head: `THEY SAID${due}`, action: i.action, detail: `"${i.quote}"`, actions: [{ id: 'later', label: 'Track it' }, DROP], flags: [], priority: 50 } }
  const head = i.kind === 'request_to_me' ? 'THEY ASKED' : i.kind === 'intro_offer' ? 'YOU OFFERED' : 'YOU SAID'
  return {
    card: {
      kind: i.kind === 'intro_offer' ? 'intro' : 'promise',
      head: head + due,
      action: i.action,
      detail: `${CHANNEL[i.channel]} → ${to}${i.draft ? `\n"${i.draft}"` : ''}`,
      actions: i.draft ? [SEND, EDIT, LATER, DROP] : [EDIT, LATER, DROP],
      flags: [],
      priority: i.kind === 'intro_offer' ? 70 : 80,
    },
    approval: i.draft ? { kind: 'dev.log', payload: { to, channel: i.channel, text: i.draft }, label: `Sending to ${first}` } : undefined,
  }
}

// Email is for formal and external people. A promise said "by email", or one with no channel whose
// person has no Telegram chat, goes to their one address from Contacts. No unique address → no change.
export async function routeEmail(built: { card: NewCard; approval?: NewApproval }, i: Detected, find: (who: string) => Promise<string | null>) {
  if (!i.draft || (i.channel !== 'email' && i.channel !== 'none')) return built
  const to = await find(i.who).catch(() => null)
  if (!to) return built
  return {
    card: { ...built.card, detail: `Email → ${i.who} <${to}>\n"${i.draft}"`, actions: [SEND, EDIT, LATER, DROP] },
    approval: { kind: 'gmail.send', payload: { to, subject: `Following up: ${i.what}`, text: i.draft }, label: `Emailing ${i.who.split(' ')[0] || 'them'}` },
  }
}

// Same commitment seen again in an overlapping window → same key.
export const keyOf = (i: Detected) => `${i.kind}:${i.who.toLowerCase()}:${i.what.toLowerCase()}`.replace(/\s+/g, ' ')

// With the wearer's Telegram connected, a promise bound for Telegram (or with no channel said) names
// the exact chat before it reaches the lens. No unique match → no Send: the wearer edits or holds it.
export async function routeTelegram(
  built: { card: NewCard; approval?: NewApproval },
  i: Detected,
  resolve: (who: string) => Promise<{ id: string; display: string } | null>,
) {
  if (!built.approval || (i.channel !== 'telegram' && i.channel !== 'none')) return built
  const peer = await resolve(i.who).catch(() => null)
  if (!peer) {
    return { card: { ...built.card, detail: `Telegram → ${i.who || 'someone'} (not in your chats)`, actions: built.card.actions.filter((a) => a.id !== 'send') } }
  }
  return {
    card: { ...built.card, detail: `Telegram → ${peer.display}
"${i.draft}"` },
    approval: { kind: 'telegram.send', payload: { peerId: peer.id, to: peer.display, text: i.draft }, label: `Sending to ${peer.display.split(' ')[0]}` },
  }
}
