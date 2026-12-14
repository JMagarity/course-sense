// A saved copy of each hole's value grid, so a hole the player has had before opens at once instead of
// being rebuilt (several seconds per real-course hole on a phone). Grids are deterministic, so a saved
// grid is exactly the one a rebuild would give, provided everything it was built from is in its key.
import type { Surface } from '../engine/types'
import type { PlayerProfile } from '../engine/player'
import type { ValueGrid } from '../engine/valueGrid'
import type { Wind } from '../engine/wind'

export interface GridStore {
  get(key: string): Promise<ValueGrid | undefined>
  put(key: string, grid: ValueGrid): Promise<void>
}

/**
 * Everything a hole's grid depends on besides the code and the course files, which `version` covers:
 * the course, whether its terrain was attached, the hole, the player's bag and the hole's wind
 * (calm whenever wind is off, so those grids are shared by every round).
 */
export type GridKeyParts = {
  version: string
  course: string
  terrain: boolean
  holeNumber: number
  profile: PlayerProfile
  wind: Wind
}

export function gridKey(p: GridKeyParts): string {
  const carry = Object.keys(p.profile.carryOverrides).sort()
    .map(k => [k, p.profile.carryOverrides[k as keyof PlayerProfile['carryOverrides']]])
  return JSON.stringify([
    p.version, p.course, p.terrain, p.holeNumber,
    p.profile.handicap, carry, p.profile.inBag, p.profile.mode,
    p.wind.x, p.wind.y,
  ])
}

const SURFACES: Surface[] = ['tee', 'fairway', 'rough', 'deep_rough', 'bunker', 'green', 'water', 'ob', 'trees']

/** How a grid is kept: the surfaces as one byte each instead of a list of strings. */
export type StoredGrid = {
  origin: { x: number; y: number }
  cell: number
  cols: number
  rows: number
  values: Float32Array
  holeNumber: number
  surfaces?: Uint8Array
}

export function encodeGrid(g: ValueGrid): StoredGrid {
  const out: StoredGrid = { origin: { ...g.origin }, cell: g.cell, cols: g.cols, rows: g.rows, values: g.values.slice(), holeNumber: g.holeNumber }
  if (g.surfaces) {
    const codes = new Uint8Array(g.surfaces.length)
    g.surfaces.forEach((s, i) => {
      const c = SURFACES.indexOf(s)
      if (c < 0) throw new Error(`Unknown surface ${s}`)
      codes[i] = c
    })
    out.surfaces = codes
  }
  return out
}

export function decodeGrid(s: StoredGrid): ValueGrid {
  const g: ValueGrid = { origin: { ...s.origin }, cell: s.cell, cols: s.cols, rows: s.rows, values: s.values.slice(), holeNumber: s.holeNumber }
  if (s.surfaces) g.surfaces = Array.from(s.surfaces, c => SURFACES[c])
  return g
}

/** For tests, and wherever IndexedDB is missing but a cache for the session is still wanted. */
export function memoryGridStore(): GridStore & { size(): number } {
  const m = new Map<string, StoredGrid>()
  return {
    async get(key) { const s = m.get(key); return s ? decodeGrid(s) : undefined },
    async put(key, grid) { m.set(key, encodeGrid(grid)) },
    size: () => m.size,
  }
}

type Row = { key: string; version: string; at: number; grid: StoredGrid }

const DB_NAME = 'course-sense-grids'
const STORE = 'grids'
/** 20-40 KB each (5 bytes a cell): a few courses for a few bags, under 8 MB in all. */
export const MAX_SAVED_GRIDS = 200

const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onerror = () => reject(tx.error)
  tx.onabort = () => reject(tx.error)
})

/**
 * Opens the saved grids in IndexedDB, dropping any saved by another version of the app (other engine
 * code or course files). Resolves null when IndexedDB is missing or will not open (some private
 * modes): the round then builds every grid, as before. Saving is best effort and never fails a round.
 */
export async function openIdbGridStore(
  version: string,
  opts: { idb?: IDBFactory; maxEntries?: number; now?: () => number } = {},
): Promise<GridStore | null> {
  const idb = opts.idb ?? (typeof indexedDB === 'undefined' ? undefined : indexedDB)
  if (!idb) return null
  const max = opts.maxEntries ?? MAX_SAVED_GRIDS
  const now = opts.now ?? Date.now
  let db: IDBDatabase
  try {
    const req = idb.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const os = req.result.createObjectStore(STORE, { keyPath: 'key' })
      os.createIndex('at', 'at')
    }
    db = await done(req)
    // Drop grids from other versions.
    const tx = db.transaction(STORE, 'readwrite')
    const cur = tx.objectStore(STORE).openCursor()
    cur.onsuccess = () => {
      const c = cur.result
      if (!c) return
      if ((c.value as Row).version !== version) c.delete()
      c.continue()
    }
    await finished(tx)
  } catch {
    return null
  }

  const trim = async () => {
    const tx = db.transaction(STORE, 'readwrite')
    const os = tx.objectStore(STORE)
    const extra = (await done(os.count())) - max
    if (extra > 0) {
      let left = extra
      const cur = os.index('at').openCursor()
      cur.onsuccess = () => {
        const c = cur.result
        if (!c || left <= 0) return
        c.delete()
        left--
        c.continue()
      }
    }
    await finished(tx)
  }

  return {
    async get(key) {
      try {
        const tx = db.transaction(STORE, 'readwrite')
        const os = tx.objectStore(STORE)
        const row = (await done(os.get(key))) as Row | undefined
        if (!row || row.version !== version) return undefined
        os.put({ ...row, at: now() }) // most recently used: the last to go when trimming
        await finished(tx)
        return decodeGrid(row.grid)
      } catch {
        return undefined
      }
    },
    async put(key, grid) {
      try {
        const tx = db.transaction(STORE, 'readwrite')
        tx.objectStore(STORE).put({ key, version, at: now(), grid: encodeGrid(grid) } satisfies Row)
        await finished(tx)
        await trim()
      } catch {
        // Full or unavailable: the grid is simply not saved.
      }
    },
  }
}
