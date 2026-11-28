// @KeptBot (PRD §7.3): the approval popup when the glasses are off. Plain Bot API over fetch with long
// polling (no webhook or public URL needed). Only the chat linked through a one-time /start token from
// the pairing page can see or act on anything.
import { randomBytes } from 'node:crypto'
import type { Db } from './db.ts'
import type { Desk } from './desk.ts'
import { getSetting, putSetting } from './secrets.ts'
import { transcribeFile } from './ears.ts'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function startBot(db: Db, desk: Desk) {
  const token = process.env.TG_BOT_TOKEN
  if (!token) return null
  const api = async (method: string, body: object) => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) })
    const j = (await res.json()) as any
    if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`)
    return j.result
  }
  const linkTokens = new Map<string, number>() // one-time /start tokens → expiry
  const messages = new Map<string, number>() // cardId → popup message id
  const chat = () => getSetting(db, 'tg.chat')
  let handler: ((text: string) => Promise<{ text: string; source: string }>) | null = null

  function linkUrl(): string {
    const t = randomBytes(12).toString('base64url')
    linkTokens.set(t, Date.now() + 15 * 60_000)
    return `https://t.me/${getSetting(db, 'tg.botUsername') ?? 'kept_glasses_bot'}?start=${t}`
  }

  // Exactly what will be sent, and buttons that call the same Desk action as the lens.
  async function popup(cardId: string) {
    const c = chat()
    const card = desk.card(cardId)
    if (!c || !card || !card.approval) return
    const text = `<b>Kept · approve?</b>\n${esc(card.view.head)}\n\n<b>${esc(card.view.action)}</b>\n${esc(card.view.detail ?? '')}`
    const button = (label: string, action: string) => ({ text: label, callback_data: `ap:${cardId}:${card.approval!.version}:${action}` })
    const m = await api('sendMessage', { chat_id: c, text, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[button('Send', 'send'), button('Later', 'later'), button('Drop', 'drop')]] } })
    messages.set(cardId, m.message_id)
  }

  async function settle(cardId: string, line: string) {
    const c = chat()
    const id = messages.get(cardId)
    if (!c || !id) return
    const card = desk.card(cardId)
    await api('editMessageText', { chat_id: c, message_id: id, parse_mode: 'HTML', text: `${esc(line)}\n\n<b>${esc(card?.view.action ?? '')}</b>`, reply_markup: { inline_keyboard: [] } }).catch(() => {})
    if (line.startsWith('√') || line.startsWith('Dropped')) messages.delete(cardId)
  }

  async function onUpdate(u: any) {
    const msg = u.message
    if (msg?.text?.startsWith('/start')) {
      const t = msg.text.split(' ')[1] ?? ''
      const exp = linkTokens.get(t)
      if (exp && exp > Date.now()) {
        linkTokens.delete(t)
        putSetting(db, 'tg.chat', String(msg.chat.id))
        putSetting(db, 'tg.user', String(msg.from.id))
        return api('sendMessage', { chat_id: msg.chat.id, text: 'Linked. When your glasses are off, anything Kept wants to send will ask you here first.' })
      }
      if (String(msg.chat.id) !== chat()) return api('sendMessage', { chat_id: msg.chat.id, text: 'This Kept bot is private.' })
      return api('sendMessage', { chat_id: msg.chat.id, text: 'Kept is linked to this chat.' })
    }
    // Chat with Kept: any text (or a voice note) in the linked chat is a request, the same as Ask on the lens.
    if (msg && !msg.text?.startsWith('/') && (msg.text || msg.voice)) {
      if (String(msg.chat.id) !== chat()) return api('sendMessage', { chat_id: msg.chat.id, text: 'This Kept bot is private.' })
      if (!handler) return
      void api('sendChatAction', { chat_id: chat(), action: 'typing' }).catch(() => {})
      let text = String(msg.text ?? '')
      if (msg.voice) {
        const key = process.env.DEEPGRAM_API_KEY
        if (!key) return api('sendMessage', { chat_id: chat(), text: 'Voice notes need speech-to-text (DEEPGRAM_API_KEY).' })
        const f = await api('getFile', { file_id: msg.voice.file_id })
        const audio = new Uint8Array(await (await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`, { signal: AbortSignal.timeout(30_000) })).arrayBuffer())
        text = await transcribeFile(key, audio, msg.voice.mime_type ?? 'audio/ogg')
        if (!text) return api('sendMessage', { chat_id: chat(), text: "I couldn't make out that voice note." })
      }
      const r = await handler(text).catch((err) => ({ text: `That failed: ${(err as Error).message}`, source: '' }))
      const heard = msg.voice ? `<i>Heard: ${esc(text)}</i>\n\n` : ''
      return api('sendMessage', { chat_id: chat(), text: `${heard}${esc(r.text)}${r.source ? `\n<i>${esc(r.source)}</i>` : ''}`, parse_mode: 'HTML' })
    }
    const cb = u.callback_query
    if (cb) {
      if (String(cb.message?.chat?.id) !== chat()) return api('answerCallbackQuery', { callback_query_id: cb.id, text: 'Not yours.' })
      const [tag, cardId, version, action] = String(cb.data).split(':')
      if (tag === 'jb') {
        // jb:<cardId>:<choice index>: answer a job's question from Telegram (same path as the lens)
        desk.act(cardId, `answer:${version}`, 0, 'bot')
        await api('answerCallbackQuery', { callback_query_id: cb.id, text: 'Answered' })
        return api('editMessageReplyMarkup', { chat_id: chat(), message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {})
      }
      if (tag === 'ap') {
        desk.act(cardId, action, Number(version), 'bot')
        const line = action === 'send' ? 'Sending… (undo on the lens or press Undo)' : action === 'drop' ? 'Dropped.' : action === 'undo' ? 'Undone. Still waiting.' : 'Later. It stays on your Desk.'
        await api('answerCallbackQuery', { callback_query_id: cb.id, text: line.split('.')[0] })
        if (action === 'send') {
          await api('editMessageReplyMarkup', { chat_id: chat(), message_id: cb.message.message_id, reply_markup: { inline_keyboard: [[{ text: 'Undo', callback_data: `ap:${cardId}:0:undo` }]] } }).catch(() => {})
        } else await settle(cardId, line)
      }
    }
  }

  let offset = 0
  let running = true
  void (async () => {
    try {
      const me = await api('getMe', {})
      putSetting(db, 'tg.botUsername', me.username)
      console.log(`[bot] @${me.username} polling${chat() ? ' (linked)' : ' (not linked yet)'}`)
    } catch (err) {
      return console.warn('[bot] disabled:', (err as Error).message)
    }
    while (running) {
      try {
        const updates = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] })
        for (const u of updates) {
          offset = u.update_id + 1
          await onUpdate(u).catch((err) => console.warn('[bot] update failed:', err.message))
        }
      } catch (err) {
        console.warn('[bot] poll failed:', (err as Error).message)
        await sleep(3000)
      }
    }
  })()

  // A message to the wearer when the glasses are off: a finished job, or a question with one-tap choices.
  async function notify(text: string, opts: { url?: string; cardId?: string; choices?: string[] } = {}) {
    const c = chat()
    if (!c) return
    const keyboard = [
      ...(opts.choices && opts.cardId ? [opts.choices.map((label, i) => ({ text: label, callback_data: `jb:${opts.cardId}:${i}:x` }))] : []),
      ...(opts.url ? [[{ text: 'Open the doc', url: opts.url }]] : []),
    ]
    await api('sendMessage', { chat_id: c, text, parse_mode: 'HTML', ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}) })
  }

  return { linkUrl, popup, settle, notify, onText: (fn: typeof handler) => void (handler = fn), linked: () => Boolean(chat()), stop: () => (running = false) }
}

export type Bot = NonNullable<ReturnType<typeof startBot>>
