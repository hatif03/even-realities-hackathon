// The ONLY module that sends anything to another person (PRD S-30, SEC-5). Plain code, no model:
// it runs exactly the payload the person approved. Real adapters (telegram.send, gmail.send,
// calendar.insert) are added here as their integrations land.

export type Result = { ok: true; ref?: string } | { ok: false; error: string }
type Adapter = (payload: any) => Promise<Result>

const adapters: Record<string, Adapter> = {
  // Development stand-in: proves the approval path end to end without touching a real account.
  async 'dev.log'(payload) {
    console.log(`[executor] dev.log → ${payload?.to ?? '?'} (${String(payload?.text ?? '').length} chars)`)
    return { ok: true, ref: `dev-${Date.now()}` }
  },
}

// Real channels are attached once their client is connected; still only reachable through execute().
export function useTelegram(tg: { send(peerId: string, text: string): Promise<string> }) {
  adapters['telegram.send'] = async (p) => ({ ok: true, ref: await tg.send(String(p.peerId), String(p.text)) })
}

export function useGmail(send: (p: { to: string; subject: string; text: string; threadId?: string; inReplyTo?: string }) => Promise<string>) {
  adapters['gmail.send'] = async (p) => ({ ok: true, ref: await send({ to: String(p.to), subject: String(p.subject), text: String(p.text), threadId: p.threadId ? String(p.threadId) : undefined, inReplyTo: p.inReplyTo ? String(p.inReplyTo) : undefined }) })
}

export function useNotion(add: (p: { name: string; due: string }) => Promise<string>) {
  adapters['notion.task'] = async (p) => ({ ok: true, ref: await add({ name: String(p.name), due: String(p.due ?? '') }) })
}

export function useCalendar(insert: (p: { summary: string; start: string; end: string; timeZone: string; attendees: string[] }) => Promise<string>) {
  adapters['calendar.insert'] = async (p) => ({ ok: true, ref: await insert(p) })
}

export async function execute(kind: string, payload: unknown): Promise<Result> {
  const adapter = adapters[kind]
  if (!adapter) return { ok: false, error: `no adapter for ${kind}` }
  try {
    return await adapter(payload)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
