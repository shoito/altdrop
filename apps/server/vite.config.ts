import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// SPA build + dev server. API and upload-proxy paths are proxied to the Hono
// dev server on :8787 (see §9.2). '/s' is proxied too, but only so that a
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
    proxy: {
      '/api': BACKEND,
      '/s': BACKEND,
      '/gcs-upload': BACKEND,
      '/healthz': BACKEND,
    },
  },
})
