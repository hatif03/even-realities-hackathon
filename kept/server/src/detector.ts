// Detector (PRD §6.5): finds promises and requests in the last few utterances and drafts the follow-up
// in the same call, so a card can reach the lens fast. Precision over recall: an unwanted card in a
// meeting costs more than a missed one (the wearer can always Mark).
import { chat, parseJson, plausibleMessage } from './llm.ts'

export type Kind = 'self_promise' | 'request_to_me' | 'their_promise' | 'schedule_request' | 'intro_offer'
export type Detected = {
  kind: Kind
  quote: string
  speaker: 'self' | 'other' | 'unknown'
  who: string // the other person, as named; '' if unknown
  what: string // the object: "one-pager", "data room"
  due: string // "tonight", "by Friday"; '' if none
  channel: 'telegram' | 'email' | 'calendar' | 'none'
  action: string // lens line, imperative, ≤ 8 words: "Send Sam the one-pager"
  draft: string // the wearer's message, ≤ 2 sentences; '' for schedule/their_promise
  when: string // schedule_request: proposed start, local 'YYYY-MM-DDTHH:MM'; else ''
  minutes: number // schedule_request: proposed length (default 30); else 0
  confidence: number
}

const KINDS = ['self_promise', 'request_to_me', 'their_promise', 'schedule_request', 'intro_offer']
const str = { type: 'string' }
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'quote', 'speaker', 'who', 'what', 'due', 'channel', 'action', 'draft', 'when', 'minutes', 'confidence'],
        properties: {
          kind: { type: 'string', enum: KINDS },
          quote: str,
          speaker: { type: 'string', enum: ['self', 'other', 'unknown'] },
          who: str,
          what: str,
          due: str,
          channel: { type: 'string', enum: ['telegram', 'email', 'calendar', 'none'] },
          action: str,
          draft: str,
          when: str,
          minutes: { type: 'number' },
          confidence: { type: 'number' },
        },
      },
    },
  },
}

const SYSTEM = `You watch a live conversation for the wearer of smart glasses and catch commitments, so the wearer can act on them with one tap.

Return only items that are real, specific and actionable:
- self_promise: the wearer commits to do something for someone ("I'll send you the deck tonight").
- request_to_me: someone asks the wearer to do something specific ("Can you send me the deck?").
- their_promise: the other person commits to do something for the wearer ("I'll get you the data room by Friday").
- schedule_request: a concrete proposal to meet at a time ("Can we do Thursday at noon?").
- intro_offer: the wearer offers to introduce two people ("I'll intro you to Priya").

Do NOT return: vague intentions ("we should grab coffee sometime", "let's stay in touch"), hedges ("I'll think about it", "maybe I can"), questions about the past, reported speech ("she said she'd send it"), hypotheticals, small talk, or anything already in the handled list.

Fields:
- speaker: lines are labelled [wearer], [other] or [unknown]. The microphone sits on the wearer's face, so an [unknown] first-person statement ("I'll send you…") is the wearer's: a self_promise, not their_promise. Use their_promise only when the line is labelled [other] or the words make clear the other person is committing ("you'll get it from me" said to the wearer is still the wearer if unlabelled).
- who: the other person's name if said or obvious; else "".
- action: what the wearer will do, imperative, at most 8 words, with the person's name ("Send Sam the one-pager"). For their_promise, what they owe ("Sam owes you the data room").
- draft: for self_promise, request_to_me and intro_offer, the message the wearer would send, in a warm, brief, professional first-person voice, at most 2 sentences, no emoji. Never use placeholders or brackets: if a name is unknown, write the message without it. Else "".
- channel: "telegram" or "email" only if mentioned or strongly implied; "calendar" for schedule_request; else "none".
- when: for schedule_request only, the proposed start as local time 'YYYY-MM-DDTHH:MM', resolved against Now ("Thursday at noon" → the coming Thursday, 12:00; "tomorrow at 3" → 15:00 unless clearly morning). '' if no clear time or for other kinds.
- minutes: for schedule_request, the proposed length in minutes if said, else 30. 0 for other kinds.
- confidence: 0–1, how sure you are this is a real commitment the wearer wants to act on.

Return {"items": []} when there is nothing.`

export async function detect(lines: { text: string; role: string }[], ctx: { now: Date; tz?: string; handled: string[]; force?: boolean }): Promise<{ items: Detected[]; ms: number }> {
  const transcript = lines.map((l) => `[${l.role === 'self' ? 'wearer' : l.role === 'other' ? 'other' : 'unknown'}] ${l.text}`).join('\n')
  const user = [
    `Now: ${new Intl.DateTimeFormat('en-GB', { timeZone: ctx.tz, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ctx.now)} (${ctx.tz ?? 'server time'})`,
    ctx.handled.length ? `Handled already:\n${ctx.handled.map((h) => `- ${h}`).join('\n')}` : 'Handled already: none',
    ctx.force ? 'The wearer pressed "Mark that": there is probably one commitment here. Return the single best one with an honest confidence.' : '',
    `Transcript (oldest first):\n${transcript}`,
  ].filter(Boolean).join('\n\n')
  // The model reasons before it answers; a reply cut short or malformed is retried once with more room,
  // because "found nothing" would silently drop what was said.
  let ms = 0
  for (const maxTokens of [1600, 3000]) {
    const res = await chat({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], schema: { name: 'detections', schema: SCHEMA }, maxTokens, timeoutMs: 20_000 })
    ms += res.ms
    try {
      const items = (parseJson<{ items?: Detected[] }>(res.content).items ?? [])
        .filter((i: Detected) => KINDS.includes(i.kind) && i.action)
        .map((i: Detected) => (i.draft && !plausibleMessage(i.draft) ? { ...i, draft: '' } : i)) // not a message → no Send
      return { items, ms }
    } catch {
      console.warn(`[detector] unparseable output (${res.content.length} chars)${maxTokens < 3000 ? ', retrying' : ''}`)
    }
  }
  return { items: [], ms }
}
