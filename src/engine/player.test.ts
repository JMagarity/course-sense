import { describe, it, expect } from 'vitest'
import { buildBag, defaultCarries, type PlayerProfile } from './player'
import type { ClubId } from './types'

const ALL: ClubId[] = ['D','3W','5W','4i','5i','6i','7i','8i','9i','PW','GW','SW','LW','P']
const base = (handicap: number): PlayerProfile => ({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' })
const club = (hcp: number, id: ClubId) => buildBag(base(hcp)).clubs.find(c => c.id === id)!

describe('defaultCarries', () => {
  it('matches anchor ranges', () => {
    expect(defaultCarries(0).D).toBeGreaterThanOrEqual(240)
    expect(defaultCarries(0).D).toBeLessThanOrEqual(260)
    expect(defaultCarries(0)['7i']).toBeGreaterThanOrEqual(155)
    expect(defaultCarries(0)['7i']).toBeLessThanOrEqual(170)
    expect(defaultCarries(18).D).toBeGreaterThanOrEqual(200)
    expect(defaultCarries(18).D).toBeLessThanOrEqual(220)
    expect(defaultCarries(18)['7i']).toBeGreaterThanOrEqual(130)
    expect(defaultCarries(18)['7i']).toBeLessThanOrEqual(145)
    expect(defaultCarries(30).D).toBeGreaterThanOrEqual(170)
    expect(defaultCarries(30).D).toBeLessThanOrEqual(190)
  })
  it('interpolates between handicaps', () => {
    const a = defaultCarries(0), b = defaultCarries(9), c = defaultCarries(18)
    for (const id of ALL.filter(i => i !== 'P')) {
      expect(b[id]).toBeLessThan(a[id])
      expect(b[id]).toBeGreaterThan(c[id])
    }
  })
  it('clamps handicap outside 0..36', () => {
    expect(defaultCarries(-5).D).toBe(defaultCarries(0).D)
    expect(defaultCarries(50).D).toBe(defaultCarries(36).D)
  })
  it('orders clubs longest to shortest at every handicap', () => {
    for (const h of [0, 7, 18, 30, 36]) {
      const c = defaultCarries(h)
      const order = ALL.filter(i => i !== 'P')
      for (let i = 1; i < order.length; i++) expect(c[order[i]]).toBeLessThan(c[order[i - 1]])
    }
  })
})

describe('buildBag dispersion', () => {
  it('latSdDeg and mishitRate increase with handicap for every club', () => {
    for (const id of ALL.filter(i => i !== 'P')) {
      const [a, b, c] = [0, 18, 30].map(h => club(h, id))
      expect(b.latSdDeg).toBeGreaterThan(a.latSdDeg)
      expect(c.latSdDeg).toBeGreaterThan(b.latSdDeg)
      expect(b.mishitRate).toBeGreaterThan(a.mishitRate)
      expect(c.mishitRate).toBeGreaterThan(b.mishitRate)
    }
  })
  it('driver is wilder than PW at a fixed handicap', () => {
    for (const h of [0, 10, 18, 30]) expect(club(h, 'D').latSdDeg).toBeGreaterThan(club(h, 'PW').latSdDeg)
  })
  it('exposes short game and putting parameters', () => {
    const lo = buildBag(base(0)), hi = buildBag(base(30))
    expect(hi.shortGameSdPct).toBeGreaterThan(lo.shortGameSdPct)
    expect(lo.shortGameSdYds).toBeCloseTo(lo.shortGameSdPct * 30 / 100, 6)
    expect(hi.putting.makeScale).toBeGreaterThan(lo.putting.makeScale)
    expect(hi.putting.threePuttPct).toBeGreaterThan(lo.putting.threePuttPct)
  })
})

describe('buildBag overrides', () => {
  it('uses override carry but keeps handicap dispersion', () => {
    const bag = buildBag({ ...base(10), carryOverrides: { '7i': 172 } })
    const c = bag.clubs.find(x => x.id === '7i')!
    expect(c.carry).toBe(172)
    expect(c.latSdDeg).toBe(club(10, '7i').latSdDeg)
    expect(c.distSdPct).toBe(club(10, '7i').distSdPct)
  })
  it('clamps absurd carries and warns about out-of-order clubs', () => {
    const bag = buildBag({ ...base(10), carryOverrides: { '7i': 400, '6i': 150 } })
    expect(bag.clubs.find(x => x.id === '7i')!.carry).toBe(350)
    expect(bag.warnings.some(w => w.includes('7i') && w.includes('6i'))).toBe(true)
  })
  it('clamps low carries to 20', () => {
    const bag = buildBag({ ...base(10), carryOverrides: { LW: 0 } })
    expect(bag.clubs.find(x => x.id === 'LW')!.carry).toBe(20)
  })
  it('has no warnings for defaults', () => {
    expect(buildBag(base(15)).warnings).toEqual([])
  })
})

describe('buildBag bag contents', () => {
  it('contains exactly the chosen clubs plus putter', () => {
    const bag = buildBag({ ...base(10), inBag: ['D', '7i', 'PW', 'P'] })
    expect(bag.clubs.map(c => c.id)).toEqual(['D', '7i', 'PW', 'P'])
  })
  it('always includes the putter, with zero carry', () => {
    const bag = buildBag({ ...base(10), inBag: ['D', '7i'] })
    const p = bag.clubs.find(c => c.id === 'P')!
    expect(p).toBeDefined()
    expect(p.carry).toBe(0)
  })
  it('still builds with only three clubs', () => {
    const bag = buildBag({ ...base(10), inBag: ['D', '7i', 'SW'] })
    expect(bag.clubs.length).toBe(4)
  })
})

describe('learning mode', () => {
  it('scales mishitRate by 0.75', () => {
    const real = buildBag(base(18)), learn = buildBag({ ...base(18), mode: 'learning' })
    real.clubs.forEach((c, i) => expect(learn.clubs[i].mishitRate).toBeCloseTo(c.mishitRate * 0.75, 10))
    expect(learn.mode).toBe('learning')
  })
})
