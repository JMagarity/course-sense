// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MAX_PRECACHE_BYTES } from './precacheLimit'

type NodeFs = { readdirSync(p: string): string[]; statSync(p: string): { size: number } }
const nodeFs = 'node:fs'
const fs = (await import(/* @vite-ignore */ nodeFs)) as NodeFs
const DIR = 'src/course'
const bins = fs.readdirSync(DIR).filter(f => f.endsWith('.terrain.bin'))

describe('terrain bins vs the Workbox precache limit', () => {
  it('finds at least one terrain bin', () => {
    expect(bins.length).toBeGreaterThan(0)
  })

  for (const f of bins) {
    it(`${f} is under maximumFileSizeToCacheInBytes (or it would drop out of the offline cache)`, () => {
      expect(fs.statSync(`${DIR}/${f}`).size).toBeLessThan(MAX_PRECACHE_BYTES)
    })
  }
})
