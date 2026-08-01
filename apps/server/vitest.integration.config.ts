import { defineConfig } from 'vitest/config'

// Integration tests spin up fake-gcs-server via testcontainers.
// They self-skip when Docker is not available.

export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
})
