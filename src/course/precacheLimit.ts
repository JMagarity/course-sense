/**
 * Largest file Workbox will precache (vite.config.ts maximumFileSizeToCacheInBytes); a file over it is silently left
 * out of the offline app download. Course data and terrain are not precached (they are cached when first used), so
 * this guards the app's own files: the main script is the largest, well under it.
 */
export const MAX_PRECACHE_BYTES = 8 * 1024 * 1024
