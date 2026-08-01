import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { RESERVED_PREFIXES } from './src/server/reserved-paths.js'

// SPA build + dev server. Every path the Hono app owns is proxied to the dev
// server on :8787 (see §9.2). '/s' is proxied too, but only so that a
// hand-typed site URL gets the 308 to the serving origin (:8788) rather than
// the SPA fallback.

const BACKEND = 'http://localhost:8787'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/public',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(RESERVED_PREFIXES.map((prefix) => [prefix, BACKEND])),
  },
})
