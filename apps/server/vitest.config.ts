import { defineConfig } from 'vitest/config'

// Two projects: server code runs on node, client code (the XHR uploader) needs
// a browser-like environment.

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'server',
          include: ['test/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'client',
          include: ['test/client/**/*.test.ts'],
          environment: 'jsdom',
        },
      },
    ],
  },
})
