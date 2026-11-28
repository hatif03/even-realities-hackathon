// Chat model client. IFM (https://docs.ifm.ai) speaks the OpenAI chat-completions shape, so this is
// one fetch with retries; base URL, key and model come from env so another provider can replace it.
// Retry rule (after OpenMausBot's limit handling): wait Retry-After on 429, back off on 408/5xx/529,
// never retry 4xx caller errors.

export type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string; tool_calls?: unknown[] }
export type ChatRequest = {
  messages: Msg[]
  schema?: { name: string; schema: object } // JSON-schema structured output
  tools?: object[]
  maxTokens?: number
  timeoutMs?: number
}
export type ChatResult = { content: string; toolCalls: { id: string; name: string; args: string }[]; usage?: { prompt_tokens: number; completion_tokens: number }; ms: number }

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const llmConfigured = () => Boolean(process.env.LLM_API_KEY || process.env.IFM_API_KEY)

export async function chat(req: ChatRequest, attempts = 3): Promise<ChatResult> {
  const base = process.env.LLM_BASE_URL || 'https://api.ifm.ai/v1'
  const key = process.env.LLM_API_KEY || process.env.IFM_API_KEY
  const model = process.env.LLM_MODEL || 'IFM/K2-Horizon-375B-A23B'
  if (!key) throw new Error('no LLM key (IFM_API_KEY or LLM_API_KEY)')
  const body = {
    model,
    messages: req.messages,
    temperature: 1.0, // IFM's recommended sampling for K2 Horizon
    top_p: 0.95,
    max_tokens: req.maxTokens ?? 1024,
    ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } } } : {}),
    ...(req.tools ? { tools: req.tools, tool_choice: 'auto' } : {}),
    // K2 otherwise writes its reasoning into the answer itself, spending the token budget before the JSON.
    // With this flag the reasoning moves to its own field and `content` is just the answer (~2x faster).
    ...(model.startsWith('IFM/') ? { chat_template_kwargs: { thinking: false } } : {}),
  }
  const started = Date.now()
  for (let i = 1; ; i++) {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(req.timeoutMs ?? 30_000),
    }).catch((err: Error) => ({ ok: false, status: 0, err }) as const)
    if ('err' in res) {
      if (i >= attempts) throw res.err
      await sleep(500 * 2 ** i)
      continue
    }
    if (res.ok) {
      const j = (await res.json()) as any
      const m = j.choices?.[0]?.message ?? {}
      return {
        content: String(m.content ?? '').trim(),
        toolCalls: (m.tool_calls ?? []).map((t: any) => ({ id: t.id, name: t.function?.name, args: t.function?.arguments ?? '{}' })),
        usage: j.usage,
        ms: Date.now() - started,
      }
    }
    const detail = await res.text().catch(() => '')
    if (!RETRYABLE.has(res.status) || i >= attempts) throw new Error(`LLM ${res.status}: ${detail.slice(0, 300)}`)
    const retryAfter = Number(res.headers.get('retry-after'))
    await sleep(retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** i)
  }
}

// Structured call that always comes back readable: K2 reasons before it answers, so a reply can run out of
// room before the JSON. One retry with twice the room; the second reply is returned as is (callers parse it).
export async function chatJson(req: ChatRequest): Promise<ChatResult> {
  const first = await chat(req)
  try {
    parseJson(first.content)
    return first
  } catch {
    console.warn(`[llm] ${req.schema?.name ?? 'reply'} unreadable (${first.content.length} chars), retrying with more room`)
  }
  const second = await chat({ ...req, maxTokens: (req.maxTokens ?? 1024) * 2 })
  return { ...second, ms: first.ms + second.ms }
}

// Structured output, read tolerantly: K2 occasionally wraps the JSON in reasoning text.
export function parseJson<T>(content: string): T {
  try {
    return JSON.parse(content) as T
  } catch {
    const a = content.indexOf('{')
    const b = content.lastIndexOf('}')
    if (a >= 0 && b > a) return JSON.parse(content.slice(a, b + 1)) as T
    throw new Error(`model returned no JSON: ${content.slice(0, 80)}`)
  }
}
