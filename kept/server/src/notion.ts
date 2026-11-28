// Notion via the official API with an internal integration token. Read-only here; writes to Notion
// (pages others can see) would go through an approval like every other send.
const VERSION = '2022-06-28'
export const notionConfigured = () => Boolean(process.env.NOTION_TOKEN)

export async function notionApi(path: string, body?: object, method?: string): Promise<any> {
  const res = await fetch(`https://api.notion.com/v1/${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': VERSION, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const j = await res.json()
  if (!res.ok) throw new Error(`notion ${res.status}: ${j.message ?? ''}`)
  return j
}

const plain = (rich: any[] = []) => rich.map((t) => t.plain_text).join('')
const titleOf = (r: any) =>
  r.object === 'database' ? plain(r.title) : plain((Object.values(r.properties ?? {}) as any[]).find((p) => p.type === 'title')?.title) || '(untitled)'

export type NotionHit = { id: string; object: 'page' | 'database'; title: string; url: string; edited: number }

export async function notionSearch(query: string, limit = 5): Promise<NotionHit[]> {
  const r = await notionApi('search', { query, page_size: limit, sort: { direction: 'descending', timestamp: 'last_edited_time' } })
  return r.results.map((x: any) => ({ id: x.id, object: x.object, title: titleOf(x), url: x.url, edited: Date.parse(x.last_edited_time) }))
}

// A page's readable text (first 100 blocks, bounded), for the model to read.
export async function notionPageText(id: string, max = 4000): Promise<string> {
  const r = await notionApi(`blocks/${id}/children?page_size=100`)
  const lines: string[] = []
  for (const b of r.results) {
    const t = b[b.type]?.rich_text
    if (!t) continue
    const text = plain(t)
    const prefix = b.type.startsWith('heading') ? '# ' : b.type === 'to_do' ? (b.to_do.checked ? '[x] ' : '[ ] ') : b.type.includes('list') ? '- ' : ''
    if (text) lines.push(prefix + text)
  }
  return lines.join('\n').slice(0, max)
}

// A database's rows as flat records (title + a few simple properties), for status rollups.
export async function notionQuery(databaseId: string, limit = 50): Promise<Record<string, string>[]> {
  const r = await notionApi(`databases/${databaseId}/query`, { page_size: limit })
  return r.results.map((page: any) => {
    const out: Record<string, string> = {}
    for (const [k, p] of Object.entries<any>(page.properties)) {
      const v =
        p.type === 'title' ? plain(p.title)
        : p.type === 'rich_text' ? plain(p.rich_text)
        : p.type === 'status' ? (p.status?.name ?? '')
        : p.type === 'select' ? (p.select?.name ?? '')
        : p.type === 'multi_select' ? p.multi_select.map((s: any) => s.name).join(', ')
        : p.type === 'people' ? p.people.map((x: any) => x.name ?? '').join(', ')
        : p.type === 'date' ? (p.date?.start ?? '')
        : p.type === 'checkbox' ? String(p.checkbox)
        : p.type === 'number' ? String(p.number ?? '')
        : ''
      if (v) out[k] = v
    }
    return out
  })
}

// Search → read the top pages' text: what a job reads from Notion for a request.
export async function notionGather(query: string, pages = 2) {
  const hits = (await notionSearch(query, 5)).filter((h) => h.object === 'page').slice(0, pages)
  return Promise.all(hits.map(async (h) => ({ title: h.title, url: h.url, edited: h.edited, text: await notionPageText(h.id, 2500).catch(() => '') })))
}
