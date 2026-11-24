import { defineConfig } from 'vite'

export default defineConfig({
  envDir: '..', // one kept/.env for server and plugin; only VITE_* values reach the browser
  server: { host: true, port: 5173, fs: { allow: ['..'] } }, // ../shared/protocol.ts
  build: { target: 'esnext' },
})
