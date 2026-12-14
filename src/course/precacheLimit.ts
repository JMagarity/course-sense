/**
 * Largest file Workbox will precache (vite.config.ts maximumFileSizeToCacheInBytes). The default is 2 MiB, and a
 * terrain bin is already just under that; a file over the limit is silently dropped from the offline cache.
 * precacheLimit.test.ts checks every src/course/*.terrain.bin against this.
 */
export const MAX_PRECACHE_BYTES = 8 * 1024 * 1024
