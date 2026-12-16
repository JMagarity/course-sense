import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA, type VitePWAOptions } from 'vite-plugin-pwa'
import { BRAND } from './src/ui/brand.ts'
import { gridCacheVersion } from './scripts/grid-cache-version.mjs'

// Same values as --accent and --paper in src/ui/theme.css.
const ACCENT = '#1d4d36'
const PAPER = '#f6f1e6'

/**
 * Largest file Workbox will precache; a file over it is silently left out of the offline app download. Course data
 * and terrain are not precached (they are cached when first used), so this guards the app's own files: the main
 * script is the largest, well under it.
 */
const MAX_PRECACHE_BYTES = 8 * 1024 * 1024

/**
 * The offline cache. The app itself (scripts, styles, fonts, icons) is downloaded at install. A real course's data
 * and terrain (assets/<slug>-<hash>.json and .terrain.bin) are not, so the download does not grow with every course:
 * each is kept on the phone the first time a round on it opens. Their names carry a content hash, so a kept copy
 * never goes stale.
 */
export const workboxOptions: Partial<VitePWAOptions['workbox']> = {
  // Everything the app needs, including the engine worker chunk (assets/engine.worker-*.js) and the fonts.
  globPatterns: ['**/*.{js,css,html,woff2,png,webmanifest}'],
  navigateFallback: 'index.html',
  cleanupOutdatedCaches: true,
  maximumFileSizeToCacheInBytes: MAX_PRECACHE_BYTES,
  runtimeCaching: [{
    urlPattern: /\/assets\/[^/]+\.(?:json|bin)$/,
    handler: 'CacheFirst',
    options: { cacheName: 'course-data', expiration: { maxEntries: 60 }, cacheableResponse: { statuses: [200] } },
  }],
}

// GitHub Pages serves the app from /course-sense/ (`npm run build:pages`); everywhere else it is at the root.
const PAGES_BASE = '/course-sense/'

export default defineConfig(({ command, mode }) => {
  const base = mode === 'pages' ? PAGES_BASE : '/'
  return {
    base,
    // Saved value grids are dropped whenever the engine code changes (each course's own hash covers its files).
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
        workbox: workboxOptions,
      }),
    ],
  }
})
