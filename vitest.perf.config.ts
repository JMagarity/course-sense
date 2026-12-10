import { defineConfig } from 'vitest/config'

// Timing checks, one file at a time so nothing else competes for the CPU: `npm run test:perf`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.perf.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    testTimeout: 60000,
  },
})
