import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { BRAND } from './src/ui/brand'
import { MAX_PRECACHE_BYTES } from './src/course/precacheLimit'
import { gridCacheVersion } from './scripts/grid-cache-version.mjs'

// Same values as --accent and --paper in src/ui/theme.css.
const ACCENT = '#1d4d36'
const PAPER = '#f6f1e6'

// GitHub Pages serves the app from /course-sense/ (`npm run build:pages`); everywhere else it is at the root.
const PAGES_BASE = '/course-sense/'

export default defineConfig(({ command, mode }) => {
  const base = mode === 'pages' ? PAGES_BASE : '/'
  return {
    base,
    // Saved value grids are dropped whenever the engine code or the course files change.
    define: { __GRID_CACHE_VERSION__: JSON.stringify(gridCacheVersion(command === 'serve')) },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['apple-touch-icon.png'],
        manifest: {
          name: BRAND.name,
          short_name: BRAND.name,
          description: BRAND.tagline,
          theme_color: ACCENT,
          background_color: PAPER,
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Everything the app needs, including the engine worker chunk (assets/engine.worker-*.js) and the fonts.
          globPatterns: ['**/*.{js,css,html,woff2,png,webmanifest,bin}'],
          navigateFallback: 'index.html',
          cleanupOutdatedCaches: true,
          // The terrain bin is ~2 MB, just under Workbox's 2 MiB default; keep headroom for re-imports and more courses.
          maximumFileSizeToCacheInBytes: MAX_PRECACHE_BYTES,
        },
      }),
    ],
  }
})
