// Kept Drive (docs/hackathon/plans/kept.md §5, after Garden's mount): Kept's memory as ordinary Docs in
// the wearer's Google Drive under /Kept, readable and editable from any device. Kept only ever creates
// files here, never overwrites one, so a person editing a Doc can't collide with the agent (Garden's
// conflict rule in its safest form).
import type { Db } from './db.ts'
import { accessToken, gfetch } from './google.ts'
import { getSetting, putSetting } from './secrets.ts'

export type Folder = 'research' | 'drafts' | 'briefs' | 'meetings'
const FOLDER = 'application/vnd.google-apps.folder'

async function findOrCreate(db: Db, name: string, parent: string | null): Promise<string> {
  const q = [`name = '${name.replace(/'/g, "\\'")}'`, `mimeType = '${FOLDER}'`, 'trashed = false', parent ? `'${parent}' in parents` : `'root' in parents`].join(' and ')
  const found = (await gfetch(db, `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`)) as { files: { id: string }[] }
  if (found.files[0]) return found.files[0].id
  const made = (await gfetch(db, 'https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }) })) as { id: string }
  return made.id
}

// /Kept/<sub>, cached; a deleted folder is simply found missing and recreated.
export async function keptFolder(db: Db, sub: Folder, fresh = false): Promise<string> {
  const key = `drive.folder.${sub}`
  const cached = getSetting(db, key)
  if (cached && !fresh) return cached
  const root = await findOrCreate(db, 'Kept', null)
  const id = await findOrCreate(db, sub, root)
  putSetting(db, key, id)
  return id
}

// A new Google Doc from plain text, in /Kept/<sub>. Returns its link.
export async function createDoc(db: Db, sub: Folder, title: string, text: string): Promise<{ id: string; url: string }> {
  for (const fresh of [false, true]) {
    const parent = await keptFolder(db, sub, fresh)
    const boundary = `kept${Date.now()}`
    const body =
      `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: title, mimeType: 'application/vnd.google-apps.document', parents: [parent] }) +
      `\r\n--${boundary}\r\ncontent-type: text/plain; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`
    const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken(db)}`, 'content-type': `multipart/related; boundary=${boundary}` },
      body,
      signal: AbortSignal.timeout(30_000),
    })
    if (res.status === 404 && !fresh) continue // the cached folder was deleted: find or make it again
    const j = (await res.json()) as { id: string; webViewLink: string; error?: { message: string } }
    if (!res.ok) throw new Error(`drive ${res.status}: ${j.error?.message ?? ''}`)
    return { id: j.id, url: j.webViewLink }
  }
  throw new Error('drive: could not create the doc')
}
