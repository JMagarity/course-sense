export type Rng = { next(): number; normal(): number }

/** mulberry32 PRNG plus Box-Muller normal samples. Deterministic per seed. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let spare: number | null = null
  const normal = (): number => {
    if (spare !== null) {
      const s = spare
      spare = null
      return s
    }
    let u = 0
    while (u === 0) u = next()
    const v = next()
    const r = Math.sqrt(-2 * Math.log(u))
    spare = r * Math.sin(2 * Math.PI * v)
    return r * Math.cos(2 * Math.PI * v)
  }
  return { next, normal }
}

/**
 * Seed of the rng for one shot: a 32-bit mix of the round seed, the hole and the stroke count.
 * Every shot draws from its own stream, so two bots playing the same seed (e.g. real and learning
 * mode) see the same draws shot for shot: a mishit roll u < p (real) vs u < 0.75 p (learning)
 * on the same u. That common-random-numbers coupling keeps the mode comparison from being
 * swamped by round-to-round noise.
 */
export function shotSeed(seed: number, hole: number, stroke: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0
  for (const k of [hole, stroke]) {
    h = Math.imul(h ^ k, 0x85ebca6b) >>> 0
    h = (h ^ (h >>> 13)) >>> 0
    h = Math.imul(h, 0xc2b2ae35) >>> 0
    h = (h ^ (h >>> 16)) >>> 0
  }
  return h
}

