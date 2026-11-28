// The Desk: ranked cards, one on the lens at a time, and the approval state machine (PRD §6.4, §6.7).
//
//            send(v)              hold elapsed          claimed        adapter
//   pending ────────▶ holding ──────────────▶ executing ──────────▶ sent | failed→pending
//      │   ◀── undo ──┘
//      └── drop ──▶ dropped      restart: holding re-armed · executing → unknown (never repeated)
import { randomUUID } from 'node:crypto'
import type { CardView, View } from '../../shared/protocol.ts'
import type { Db } from './db.ts'
import { execute as runAdapter, type Result } from './executor.ts'

export type NewCard = Omit<CardView, 'type' | 'id' | 'version' | 'position'> & { priority: number }
export type NewApproval = { kind: string; payload: unknown; label: string }

type CardRow = { id: string; view_json: string; status: string; approval_id: string | null }
type ApprovalRow = { id: string; card_id: string; kind: string; payload_json: string; label: string; version: number; status: string; send_at: number | null }


export function createDesk(
  db: Db,
  show: (v: View) => void,
  opts: { holdMs?: number; noticeMs?: number; quietMs?: number; execute?: (kind: string, payload: unknown) => Promise<Result> } = {},
) {
  const holdMs = opts.holdMs ?? 5000
  const noticeMs = opts.noticeMs ?? 1500
  const execute = opts.execute ?? runAdapter
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let notice: { text: string; hero?: string; until: number } | null = null
  // Speech in the last 20 s = in a conversation: the ambient lens goes Quiet (PRD S-10).
  const QUIET_MS = opts.quietMs ?? 20_000
  let lastSpeech = 0
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  const inConversation = () => Date.now() - lastSpeech < QUIET_MS
  function heard() {
    const was = inConversation()
    lastSpeech = Date.now()
    clearTimeout(quietTimer)
    quietTimer = setTimeout(refresh, QUIET_MS + 50)
    if (!was) refresh()
  }
  let activeJobs = () => 0
  // Times on the lens follow the glasses' time zone (sent on connect), falling back to KEPT_TZ.
  let timeZone = process.env.KEPT_TZ || undefined
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })
  function setTimeZone(tz: string) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: tz })
      timeZone = tz
    } catch {
      /* unknown zone: keep the current one */
    }
  }

  const card = (id: string) => db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as CardRow | undefined
  const approval = (id: string | null) => (id ? (db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as ApprovalRow | undefined) : undefined)
  const setCard = (id: string, status: string) => db.prepare('UPDATE cards SET status = ? WHERE id = ?').run(status, id)

  // Outcome events for other surfaces (the Telegram popup).
  type DeskEvent = { type: 'added' | 'sent' | 'failed' | 'dropped' | 'action'; cardId: string; actionId?: string; ref?: string | null }
  const listeners: ((e: DeskEvent) => void)[] = []
  const emit = (e: DeskEvent) => listeners.forEach((fn) => fn(e))

  // One card as a surface needs it: its view, and its approval's version/label when it has one.
  function cardInfo(id: string) {
    const c = card(id)
    if (!c) return undefined
    const a = approval(c.approval_id)
    return { view: JSON.parse(c.view_json) as Omit<CardView, 'type' | 'id' | 'version'>, status: c.status, ref: (c as CardRow & { ref?: string }).ref ?? null, approval: a && { version: a.version, label: a.label, status: a.status } }
  }

  function add(c: NewCard, a?: NewApproval, ref?: string) {
    const { priority, ...view } = c
    const id = randomUUID()
    const approvalId = a ? randomUUID() : null
    const now = Date.now()
    db.prepare('INSERT INTO cards (id, view_json, priority, approval_id, created_at, ref) VALUES (?, ?, ?, ?, ?, ?)').run(id, JSON.stringify(view), priority, approvalId, now, ref ?? null)
    if (a) db.prepare('INSERT INTO approvals (id, card_id, kind, payload_json, label, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(approvalId, id, a.kind, JSON.stringify(a.payload), a.label, now)
    refresh()
    emit({ type: 'added', cardId: id })
    return id
  }

  // What the lens should show right now.
  function view(): View {
    const now = Date.now()
    if (notice && now < notice.until) return { type: 'notice', text: notice.text, ...(notice.hero ? { hero: notice.hero } : {}) }
    const holding = db.prepare("SELECT * FROM approvals WHERE status = 'holding' ORDER BY send_at LIMIT 1").get() as ApprovalRow | undefined
    if (holding) {
      const v = JSON.parse(card(holding.card_id)!.view_json) as CardView
      return { type: 'undo', cardId: holding.card_id, head: (v.detail ?? v.head).split('\n')[0], label: holding.label, ms: Math.max(0, (holding.send_at ?? now) - now) }
    }
    const pending = db.prepare("SELECT * FROM cards WHERE status = 'pending' ORDER BY priority DESC, created_at ASC").all() as CardRow[]
    if (pending.length) {
      const top = pending[0]
      return { ...(JSON.parse(top.view_json) as CardView), type: 'card', id: top.id, version: approval(top.approval_id)?.version ?? 1, position: { i: 1, n: pending.length } }
    }
    const held = (db.prepare("SELECT COUNT(*) AS n FROM cards WHERE status = 'held'").get() as { n: number }).n
    const quiet = inConversation()
    return { type: 'ambient', mode: 'ears', context: quiet ? 'In conversation' : 'Between', waiting: held, jobs: activeJobs(), quiet } // mode is the session's
  }
  const refresh = () => show(view())

  function arm(id: string, ms: number) {
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => void fire(id), ms))
  }

  async function fire(id: string) {
    timers.delete(id)
    // Atomic claim: only one caller ever moves holding → executing, so a send cannot happen twice.
    if (db.prepare("UPDATE approvals SET status = 'executing' WHERE id = ? AND status = 'holding'").run(id).changes !== 1) return
    const a = approval(id)!
    const result = await execute(a.kind, JSON.parse(a.payload_json))
    db.prepare('UPDATE approvals SET status = ?, result_json = ? WHERE id = ?').run(result.ok ? 'sent' : 'pending', JSON.stringify(result), id)
    if (result.ok) setCard(a.card_id, 'done')
    emit({ type: result.ok ? 'sent' : 'failed', cardId: a.card_id })
    notice = { text: result.ok ? `√ Sent · ${hhmm(Date.now())}` : `! Couldn't send · tap Send to retry`, hero: result.ok ? 'SENT' : undefined, until: Date.now() + noticeMs }
    refresh()
    setTimeout(refresh, noticeMs)
  }

  // A choice from the lens or the bot. `version` must match, so a stale screen can't approve an edited draft.
  function act(cardId: string, actionId: string, version: number, via: 'lens' | 'bot' = 'lens') {
    const c = card(cardId)
    const a = approval(c?.approval_id ?? null)
    if (c && a) {
      if (actionId === 'send' && c.status === 'pending' && a.status === 'pending' && a.version === version) {
        const sendAt = Date.now() + holdMs
        db.prepare("UPDATE approvals SET status = 'holding', send_at = ?, decided_via = ? WHERE id = ?").run(sendAt, via, a.id)
        arm(a.id, holdMs)
      } else if (actionId === 'undo' && a.status === 'holding') {
        clearTimeout(timers.get(a.id))
        db.prepare("UPDATE approvals SET status = 'pending', send_at = NULL WHERE id = ? AND status = 'holding'").run(a.id)
      }
    }
    if (c && actionId === 'later' && c.status === 'pending') setCard(c.id, 'held')
    if (c && actionId === 'ok' && (c.status === 'pending' || c.status === 'held')) setCard(c.id, 'done')
    // Anything else belongs to whatever made the card (a job's answer, a retry): pass it on.
    if (c && !['send', 'undo', 'later', 'drop', 'ok'].includes(actionId) && c.status === 'pending') emit({ type: 'action', cardId: c.id, actionId, ref: (c as CardRow & { ref?: string }).ref ?? null })
    if (c && actionId === 'drop' && (c.status === 'pending' || c.status === 'held')) {
      setCard(c.id, 'dropped')
      if (a?.status === 'pending') db.prepare("UPDATE approvals SET status = 'dropped' WHERE id = ?").run(a.id)
      emit({ type: 'dropped', cardId: c.id })
    }
    refresh()
  }

  // After a restart: re-arm undo windows; a send that was mid-flight is marked unknown, never repeated.
  for (const a of db.prepare("SELECT id, send_at FROM approvals WHERE status = 'holding'").all() as ApprovalRow[]) arm(a.id, Math.max(0, (a.send_at ?? 0) - Date.now()))
  for (const a of db.prepare("SELECT card_id FROM approvals WHERE status = 'executing'").all() as ApprovalRow[]) setCard(a.card_id, 'held')
  db.prepare("UPDATE approvals SET status = 'unknown' WHERE status = 'executing'").run()

  // Edit by voice: new draft text on a pending card. The version bumps, so an approval tapped on a screen
  // that still showed the old text is refused (S-31).
  function updateDraft(cardId: string, text: string) {
    const c = card(cardId)
    const a = approval(c?.approval_id ?? null)
    if (!c || !a || a.status !== 'pending' || c.status !== 'pending') return false
    const payload = JSON.parse(a.payload_json) as { text?: string }
    if (typeof payload.text !== 'string') return false
    const view = JSON.parse(c.view_json) as CardView
    const quoted = `"${payload.text}"`
    view.detail = view.detail?.includes(quoted) ? view.detail.replace(quoted, `"${text}"`) : `${view.detail ?? ''}\n"${text}"`.trim()
    db.prepare('UPDATE approvals SET payload_json = ?, version = version + 1 WHERE id = ?').run(JSON.stringify({ ...payload, text }), a.id)
    db.prepare('UPDATE cards SET view_json = ? WHERE id = ?').run(JSON.stringify(view), c.id)
    refresh()
    return true
  }
  const draftOf = (cardId: string) => {
    const a = approval(card(cardId)?.approval_id ?? null)
    return a ? (JSON.parse(a.payload_json) as { text?: string }).text : undefined
  }

  // For the dashboard: what is waiting, held, and recently settled.
  function list() {
    const rows = db.prepare("SELECT c.id, c.view_json, c.status, c.created_at, a.status AS a_status FROM cards c LEFT JOIN approvals a ON a.id = c.approval_id ORDER BY c.created_at DESC LIMIT 40").all() as { id: string; view_json: string; status: string; created_at: number; a_status: string | null }[]
    return rows.map((r) => {
      const v = JSON.parse(r.view_json) as CardView
      return { id: r.id, head: v.head, action: v.action, detail: v.detail ?? '', status: r.status, approval: r.a_status, at: r.created_at }
    })
  }

  const settle = (id: string) => setCard(id, 'done')
  return { add, act, view, refresh, heard, setTimeZone, settle, setJobCounter: (fn: () => number) => (activeJobs = fn), card: cardInfo, list, updateDraft, draftOf, on: (fn: (e: DeskEvent) => void) => listeners.push(fn), stop: () => (timers.forEach(clearTimeout), clearTimeout(quietTimer)) }
}

export type Desk = ReturnType<typeof createDesk>
