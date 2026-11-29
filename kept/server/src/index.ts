// Crash guard (after OpenMausBot's): a lost socket or an unhandled rejection is survivable, so log it;
// anything else may have left shared state wrong, so exit and let the supervisor restart cleanly.
process.on('unhandledRejection', (err) => console.error('[crash-guard] unhandled rejection:', err))
process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  if (['EPIPE', 'ECONNRESET', 'ECONNABORTED'].includes(err.code ?? '')) return void console.warn('[crash-guard] socket gone:', err.code)
  console.error('[crash-guard] fatal:', err)
  process.exit(1)
})

import { openDb } from './db.ts'
import { createApp } from './app.ts'
import { startMulti } from './multi.ts'

const port = Number(process.env.PORT ?? 8787)
// KEPT_MULTI=1: a public server where each person who pairs gets a private Kept of their own (multi.ts).
if (process.env.KEPT_MULTI === '1') startMulti(port)
else createApp(openDb()).server.listen(port, () => {
  console.log(`kept server on http://localhost:${port}  (pair at /pair)`)
  if (!process.env.DEEPGRAM_API_KEY) console.log('no DEEPGRAM_API_KEY: transcription off; use POST /dev/say to inject speech')
})
