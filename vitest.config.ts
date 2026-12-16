import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/preloadCourses.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.calibrate.test.ts', '**/*.perf.test.ts'],
  },
})
