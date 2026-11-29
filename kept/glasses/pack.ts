// `npm run pack`: build, then package kept.ehpk with a network whitelist that matches the server this build
// talks to (VITE_KEPT_SERVER from kept/.env; the local dev server if unset). A build for real G2 hardware
// needs a server the phone can reach over HTTPS: set VITE_KEPT_SERVER=https://your-host before packing.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'

const env = Object.fromEntries(
  (() => { try { return readFileSync('../.env', 'utf8') } catch { return '' } })()
    .split('\n').map((l) => /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(l)).filter(Boolean).map((m) => [m![1], m![2]]),
)
const server = new URL(process.env.VITE_KEPT_SERVER || env.VITE_KEPT_SERVER || 'http://localhost:8787')
const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
const net = manifest.permissions.find((p: { name: string }) => p.name === 'network')
net.whitelist = [server.origin, `${server.protocol === 'https:' ? 'wss' : 'ws'}://${server.host}`]
writeFileSync('.pack-app.json', JSON.stringify(manifest, null, 2))
try {
  execFileSync(process.execPath, ['node_modules/@evenrealities/evenhub-cli/main.js', 'pack', '.pack-app.json', 'dist', '-o', 'kept.ehpk', '--sdk-ver', '0.0.16'], { stdio: 'inherit' })
} finally {
  rmSync('.pack-app.json', { force: true })
}
console.log(`kept.ehpk → talks to ${server.origin}`)
