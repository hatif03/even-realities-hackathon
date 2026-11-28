// `npm run smoke [-- --paid]`: asks the running server to test every live integration and prints a table.
const base = process.env.KEPT_PUBLIC_URL || `http://localhost:${process.env.PORT || 8787}`
const paid = process.argv.includes('--paid') ? '?paid=1' : ''
const res = await fetch(`${base}/api/selftest${paid}`, { headers: { authorization: `Bearer ${process.env.DEBUG_TOKEN}` } }).catch(() => null)
if (!res) throw new Error(`server not reachable at ${base}; start it with npm start`)
const { checks } = (await res.json()) as { checks: { name: string; ok: boolean | null; ms: number; detail: string }[] }
for (const c of checks) console.log(`${c.ok === null ? '·  SKIP' : c.ok ? '√  PASS' : '!  FAIL'}  ${c.name.padEnd(20)} ${String(c.ms).padStart(5)} ms  ${c.detail}`)
process.exit(checks.some((c) => c.ok === false) ? 1 : 0)
