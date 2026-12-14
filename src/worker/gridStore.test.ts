// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { decodeGrid, encodeGrid, gridKey, openIdbGridStore, type GridKeyParts } from './gridStore'
import type { ValueGrid } from '../engine/valueGrid'

const parts: GridKeyParts = {
  version: 'v1', course: 'Commonwealth National Golf Club', terrain: true, holeNumber: 11,
  profile: { handicap: 18, carryOverrides: { D: 230, '7i': 150 }, inBag: ['D', '7i', 'PW'], mode: 'real' },
  wind: { x: 0, y: 0 },
}

const grid = (holeNumber = 1, fill = 3.5): ValueGrid => ({
  origin: { x: -10, y: -5 }, cell: 5, cols: 3, rows: 2, holeNumber,
  values: new Float32Array([fill, NaN, 4.25, 1 / 3, NaN, 2]),
  surfaces: ['tee', 'water', 'fairway', 'green', 'ob', 'trees'],
})

describe('gridKey', () => {
  it('changes with every part a grid depends on', () => {
    const base = gridKey(parts)
    const variants: GridKeyParts[] = [
      { ...parts, version: 'v2' },
      { ...parts, course: 'Harrowgate' },
      { ...parts, terrain: false },
      { ...parts, holeNumber: 12 },
      { ...parts, profile: { ...parts.profile, handicap: 17 } },
      { ...parts, profile: { ...parts.profile, carryOverrides: { D: 231, '7i': 150 } } },
      { ...parts, profile: { ...parts.profile, inBag: ['D', '7i'] } },
      { ...parts, profile: { ...parts.profile, mode: 'tour' as never } },
      { ...parts, wind: { x: 0.5, y: 0 } },
    ]
    const keys = variants.map(gridKey)
    for (const k of keys) expect(k).not.toBe(base)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('does not depend on the order the carry overrides were set in', () => {
    const swapped = { ...parts, profile: { ...parts.profile, carryOverrides: { '7i': 150, D: 230 } } }
    expect(gridKey(swapped)).toBe(gridKey(parts))
  })
})

describe('encodeGrid / decodeGrid', () => {
  it('round-trips exactly, water and OB (NaN) and surfaces included', () => {
    const g = grid()
    const back = decodeGrid(structuredClone(encodeGrid(g)))
    expect(back).toEqual(g)
    expect(Array.from(back.values, v => Object.is(v, NaN))).toEqual([false, true, false, false, true, false])
  })

  it('keeps grids without surfaces (older builds) as they are', () => {
    const { surfaces: _, ...plain } = grid()
    expect(decodeGrid(encodeGrid(plain)).surfaces).toBeUndefined()
  })
})

describe('openIdbGridStore', () => {
  it('saves and loads a grid bit-identical, and misses an unknown key', async () => {
    const store = (await openIdbGridStore('v1', { idb: new IDBFactory() }))!
    await store.put('a', grid())
    expect(await store.get('a')).toEqual(grid())
    expect(await store.get('b')).toBeUndefined()
  })

  it('drops grids saved by another version of the app when opened', async () => {
    const idb = new IDBFactory()
    const v1 = (await openIdbGridStore('v1', { idb }))!
    await v1.put('a', grid())
    const v2 = (await openIdbGridStore('v2', { idb }))!
    expect(await v2.get('a')).toBeUndefined()
    const v1Again = (await openIdbGridStore('v1', { idb }))!
    expect(await v1Again.get('a')).toBeUndefined() // gone for good, not just hidden
  })

  it('keeps at most maxEntries, dropping the least recently used', async () => {
    let t = 0
    const store = (await openIdbGridStore('v1', { idb: new IDBFactory(), maxEntries: 2, now: () => ++t }))!
    await store.put('a', grid(1))
    await store.put('b', grid(2))
    await store.get('a') // a is now newer than b
    await store.put('c', grid(3))
    expect(await store.get('b')).toBeUndefined()
    expect((await store.get('a'))?.holeNumber).toBe(1)
    expect((await store.get('c'))?.holeNumber).toBe(3)
  })

  it('is null where there is no IndexedDB', async () => {
    const g = globalThis as { indexedDB?: unknown }
    const had = g.indexedDB
    delete g.indexedDB
    try {
      expect(await openIdbGridStore('v1')).toBeNull()
    } finally {
      if (had !== undefined) g.indexedDB = had
    }
  })
})
