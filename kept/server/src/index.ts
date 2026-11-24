import { openDb } from './db.ts'
import { createApp } from './app.ts'

const port = Number(process.env.PORT ?? 8787)
const { server } = createApp(openDb())
server.listen(port, () => {
  console.log(`kept server on http://localhost:${port}  (pair at /pair)`)
  if (!process.env.DEEPGRAM_API_KEY) console.log('no DEEPGRAM_API_KEY: transcription off; use POST /dev/say to inject speech')
})
