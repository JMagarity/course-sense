import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadTerrainBin, resetTerrainLoader } from './terrainLoader'
import { loadCourse } from './course'
import type { Course } from '../engine/types'

const commonwealth = loadCourse('Commonwealth National Golf Club')

beforeEach(() => { resetTerrainLoader() })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('loadTerrainBin', () => {
  it('resolves null for a failed fetch, logs once and does not refetch', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('offline') })
    vi.stubGlobal('fetch', fetchMock)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await loadTerrainBin(commonwealth)).toBeNull()
    expect(await loadTerrainBin(commonwealth)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('resolves null for a non-ok response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 }) as Response))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await loadTerrainBin(commonwealth)).toBeNull()
  })

  it('returns the bytes once and shares them across calls', async () => {
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const raw = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => buf }) as unknown as Response)
    vi.stubGlobal('fetch', fetchMock)
    const a = await loadTerrainBin(commonwealth)
    const b = await loadTerrainBin(commonwealth)
    expect(a?.byteLength).toBe(buf.byteLength)
    expect(b).toBe(a)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('treats a file that does not fit the course as a failed load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) as unknown as Response))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await loadTerrainBin(commonwealth)).toBeNull()
  })

  it('does not fetch for a course without a terrain file', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadTerrainBin(loadCourse())).toBeNull()
    const unknown: Course = { ...commonwealth, name: 'Nowhere', terrainFile: 'nowhere.bin' }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await loadTerrainBin(unknown)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
