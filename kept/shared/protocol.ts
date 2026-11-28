// Plugin <-> server protocol (PRD §5.8). Types only, plus the binary frame tags.
// The server sends view models; the plugin owns layout.

export type Mode = 'ears' | 'mark' | 'paused'
export type Flag = 'newRecipient' | 'externalShare' | 'forwardsInbound' | 'linkOrMoney'
export type Action = { id: string; label: string }
export type Span = [string, string] // "HH:MM", "HH:MM"

// quiet: in a conversation → one status line, faces clear. Otherwise the Glance: dot clock, next event, counts.
export type AmbientView = { type: 'ambient'; mode: Mode; context: string; waiting: number; jobs: number; quiet?: boolean; next?: { at: string; title: string } }
export type CardView = {
  type: 'card'
  kind: 'promise' | 'schedule' | 'intro' | 'brief' | 'nudge' | 'reply' | 'recap' | 'errand' | 'job'
  id: string
  version: number
  head: string
  action: string
  detail?: string
  say?: string
  strip?: { day: string; from: string; to: string; busy: Span[]; asked?: Span; offer?: Span }
  actions: Action[]
  flags: Flag[]
  position?: { i: number; n: number }
}
export type UndoView = { type: 'undo'; cardId: string; head: string; label: string; ms: number }
export type DeskView = { type: 'desk'; head: string; items: Action[] }
// One dim line: errors ("! Offline · retrying") and confirmations ("√ Sent to Sam · 10:04").
// `hero`: an optional dot-matrix word for moments that deserve it ("SENT").
export type NoticeView = { type: 'notice'; text: string; hero?: string }
// Ask: the wearer's question, the answer (or "Thinking…"), its source, and what to do next.
export type AnswerView = { type: 'answer'; id: string; question: string; answer: string; source: string; actions: Action[] }
// Panel: a dense two-column read (Brief, Status). Left = the headline facts, right = the detail.
export type PanelView = { type: 'panel'; id: string; head: string; left: string[]; right: string[]; foot: string; actions: Action[] }
export type View = AmbientView | CardView | UndoView | DeskView | NoticeView | AnswerView | PanelView

// Contextual menu item ids, shared so the server can act on Brief and Status.
export const MENU = { wrap: 1, ask: 2, desk: 3, mode: 4, pause: 5, brief: 6, status: 7, inbox: 8 } as const

export type ClientMsg =
  | { t: 'hello'; mode: Mode; launch: string; sdk: string; tz: string }
  | { t: 'input'; kind: string; source: number; layout: string; index?: number; itemId?: number }
  | { t: 'action'; cardId: string; actionId: string; version: number }
  | { t: 'ptt'; phase: 'start' | 'end'; purpose: 'ask' | 'edit'; cardId?: string }
  | { t: 'mark' }
  | { t: 'mode'; mode: Mode; until?: string }
  | { t: 'status'; wearing?: boolean; battery?: number }

export type ServerMsg =
  | { t: 'view'; view: View }
  | { t: 'patch'; field: 'answer' | 'source' | 'action' | 'head'; text: string }

// First byte of every binary frame (PRD G-21..G-23).
export const FRAME = { stream: 1, mark: 2, ptt: 3 } as const
// Second byte of a stream frame: speakerRole as the plugin saw it.
export const ROLE = { unknown: 0, self: 1, other: 2 } as const

// Close code the server uses when a device token is unknown, so the plugin re-pairs.
export const CLOSE_UNPAIRED = 4401
