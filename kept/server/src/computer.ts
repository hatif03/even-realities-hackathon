// Kept's own computer (CreateOS sandboxes). When a task needs a real machine, any agent can borrow a
// fresh sandbox for it: background research and drafting jobs, which Ask on the lens, @KeptBot on
// Telegram and routines all hand work to. The machine reads public web pages and runs short Python
// scripts, then is deleted when the task is done.
// The sandbox never holds the person's accounts or tokens. Untrusted pages and code run there, not on the
// Kept server, and whatever comes back is treated as untrusted text. It is used only when a task asks
// for it, and stops itself after 10 idle minutes if anything goes wrong.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const CLI = process.env.CREATEOS_CLI || 'createos'
const SHAPE = process.env.KEPT_COMPUTER_SHAPE || 's-0.25vcpu-512mb'

const cli = (args: string[], timeoutMs = 120_000) =>
  new Promise<string>((ok, fail) =>
    execFile(CLI, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) =>
      err ? fail(new Error(`createos ${args[1] ?? args[0]}: ${String(stderr || err.message).replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 200)}`)) : ok(String(stdout)),
    ),
  )

let available: Promise<boolean> | null = null
export const computerAvailable = () => (available ??= process.env.CREATEOS_API_KEY ? cli(['whoami'], 20_000).then(() => true, () => false) : Promise.resolve(false))

// The page reader that runs inside the sandbox: fetch, drop scripts and styles, keep readable text.
const READER = `import sys, re, urllib.request
from html.parser import HTMLParser
class P(HTMLParser):
    def __init__(s): super().__init__(); s.out=[]; s.skip=0; s.title=''; s.t=False
    def handle_starttag(s,t,a):
        if t in ('script','style','noscript','svg','template','nav','footer'): s.skip+=1
        if t=='title': s.t=True
        if t in ('p','br','li','h1','h2','h3','h4','div','tr','section','article'): s.out.append('\\n')
    def handle_endtag(s,t):
        if t in ('script','style','noscript','svg','template','nav','footer') and s.skip: s.skip-=1
        if t=='title': s.t=False
    def handle_data(s,d):
        if s.t: s.title+=d
        elif not s.skip: s.out.append(d)
req=urllib.request.Request(sys.argv[1], headers={'User-Agent':'Mozilla/5.0 (compatible; KeptBot/1.0)'})
p=P(); p.feed(urllib.request.urlopen(req, timeout=20).read(3000000).decode('utf-8','replace'))
lines=[l.strip() for l in re.sub(r'[ \\t\\r\\f\\v]+',' ',''.join(p.out)).split('\\n')]
keep=[l for l in lines if len(l)>=40 or re.search(r'[$€£₹]|\\d', l)]
print((p.title.strip()+'\\n' if p.title.strip() else '')+'\\n'.join(keep)[:int(sys.argv[2])])
`
const B64 = (s: string) => Buffer.from(s).toString('base64')
const PUBLIC_URL = /^https?:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:[/?#][^\s'"\\`]*)?$/

export type Computer = {
  read(url: string): Promise<string>
  python(code: string): Promise<string>
}

// At most KEPT_COMPUTER_MAX sandboxes at once per server (one CreateOS account can serve many people on a
// shared server); a task waits up to a minute for a free one, then goes on without it.
const MAX = Number(process.env.KEPT_COMPUTER_MAX ?? 2)
let inUse = 0
async function slot() {
  for (let waited = 0; inUse >= MAX; waited += 1000) {
    if (waited > 60_000) throw new Error('all computers are busy')
    await new Promise((r) => setTimeout(r, 1000))
  }
  inUse++
}

// Borrow a sandbox for the length of `fn`; it is deleted afterwards, whatever happens.
export async function withComputer<T>(fn: (pc: Computer) => Promise<T>, log: (line: string) => void = () => {}): Promise<T> {
  await slot()
  try {
    return await borrow(fn, log)
  } finally {
    inUse--
  }
}

async function borrow<T>(fn: (pc: Computer) => Promise<T>, log: (line: string) => void): Promise<T> {
  const name = `kept-${randomBytes(4).toString('hex')}`
  log('Opening its own computer')
  await cli(['sandbox', 'create', '--shape', SHAPE, '--rootfs', 'devbox:1', '--name', name, '--auto-pause', '10m'])
  const exec = (sh: string, timeoutMs = 90_000) => cli(['sandbox', 'exec', name, '--', 'sh', '-c', sh], timeoutMs)
  try {
    await exec(`echo ${B64(READER)} | base64 -d > /tmp/read.py`)
    const pc: Computer = {
      async read(url) {
        if (!PUBLIC_URL.test(url)) throw new Error(`not a public web address: ${url}`)
        log(`Reading ${new URL(url).host}`)
        return (await exec(`python3 /tmp/read.py '${url}' 6000`)).trim()
      },
      async python(code) {
        log('Running a script on its computer')
        return (await exec(`echo ${B64(code)} | base64 -d > /tmp/job.py && timeout 60 python3 /tmp/job.py 2>&1 | head -c 4000`, 100_000)).trim()
      },
    }
    return await fn(pc)
  } finally {
    await cli(['sandbox', 'rm', name, '--yes'], 60_000).catch((err) => console.warn('[computer] could not delete', name, (err as Error).message))
  }
}
