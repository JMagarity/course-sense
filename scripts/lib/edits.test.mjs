import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { validateEdits, loadEdits, applyEdits, EditsError } from './edits.mjs'
import { parseOsm } from './osm-parse.mjs'
import { miniMap } from './test-maps.mjs'

const W = 'courses/x/edits.json'
const line = (hole, extra = {}) => ({ hole, points: [[-75, 40], [-75, 40.003]], ...extra })
const sq = [[-75.01, 40], [-75.009, 40], [-75.009, 40.001]]
const bad = (obj, msg) => expect(() => validateEdits({ version: 1, ...obj }, W)).toThrow(`${W}: ${msg}`)

describe('validateEdits', () => {
  it('fills in missing lists', () => {
    expect(validateEdits({ version: 1 }, W)).toEqual({ version: 1, holeLines: [], areas: [], hidden: [], renumber: [] })
  })
  it('says what is wrong, and where', () => {
    expect(() => validateEdits({ version: 2 }, W)).toThrow(`${W}: version must be 1`)
    expect(() => validateEdits({ version: 2 }, W)).toThrow(EditsError)
    bad({ holeLines: [line(19)] }, 'holeLines[0]: hole must be a whole number 1-18')
    bad({ holeLines: [line(3, { par: 6 })] }, 'holeLines[0]: par must be 3, 4 or 5')
    bad({ holeLines: [{ hole: 3, points: [[-75, 40]] }] }, 'holeLines[0]: needs at least 2 points')
    bad({ areas: [{ surface: 'tee', points: sq }, { surface: 'tee', points: sq }, { surface: 'sand', points: sq }] },
      'areas[2]: surface "sand" is not one of tee, green, fairway, bunker, water, trees, rough')
    bad({ areas: [{ surface: 'tee', points: sq.slice(0, 2) }] }, 'areas[0]: needs at least 3 points to close')
    bad({ hidden: ['node/5'] }, 'hidden[0]: "node/5" is not way/N or relation/N')
    bad({ renumber: [{ id: 'relation/5', hole: 3 }] }, 'renumber[0]: id must be way/N')
    bad({ renumber: [{ id: 'way/5', hole: 0 }] }, 'renumber[0]: hole must be a whole number 1-18')
    bad({ holeLines: [{ hole: 3, points: [[-75, 40], [200, 40]] }] }, 'holeLines[0].points[1]: not [lon, lat]')
    bad({ boundary: sq.slice(0, 2) }, 'boundary: needs at least 3 points')
  })
})

describe('loadEdits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edits-'))
  it('is null when the course has no edits file', () => {
    expect(loadEdits(path.join(dir, 'none.json'), W)).toBeNull()
  })
  it('a file that is not JSON stops with a message naming it', () => {
    fs.writeFileSync(path.join(dir, 'broken.json'), '{')
    expect(() => loadEdits(path.join(dir, 'broken.json'), W)).toThrow(new RegExp(`^${W}: not valid JSON \\(`))
  })
  it('a valid file is loaded and validated', () => {
    fs.writeFileSync(path.join(dir, 'ok.json'), JSON.stringify({ version: 1, hidden: ['way/1'] }))
    expect(loadEdits(path.join(dir, 'ok.json'), W).hidden).toEqual(['way/1'])
  })
})

describe('applyEdits', () => {
  const parsed = () => parseOsm(miniMap(['1', '2', '3']))
  const lineIdOf = (p, ref) => [...p.ways.values()].find(w => w.tags.golf === 'hole' && w.tags.ref === ref).id
  const holeRefs = p => [...p.ways.values()].filter(w => w.tags.golf === 'hole').map(w => w.tags.ref).sort()

  it('a hidden way is gone; the input is left as it was', () => {
    const p = parsed(), id = lineIdOf(p, '2')
    const out = applyEdits(p, validateEdits({ version: 1, hidden: [`way/${id}`] }, W))
    expect(out.parsed.ways.has(id)).toBe(false)
    expect(p.ways.has(id)).toBe(true)
    expect(out.applied).toBe(1)
  })
  it('a hidden relation is gone', () => {
    const p = parseOsm(miniMap(['1'], { boundaryRelation: true }))
    const out = applyEdits(p, validateEdits({ version: 1, hidden: [`relation/${p.relations[0].id}`] }, W))
    expect(out.parsed.relations).toHaveLength(0)
  })
  it('an id no longer in the map is a note and not counted', () => {
    const out = applyEdits(parsed(), validateEdits({ version: 1, hidden: ['way/999999'], renumber: [{ id: 'way/888888', hole: 12 }] }, W))
    expect(out.notes).toEqual(['edits: way/999999 is not in the map (hidden)', 'edits: way/888888 is not in the map (renumbered to 12)'])
    expect(out.applied).toBe(0)
  })
  it('a renumbered line takes its new number', () => {
    const p = parsed()
    const out = applyEdits(p, validateEdits({ version: 1, renumber: [{ id: `way/${lineIdOf(p, '3')}`, hole: 12 }] }, W))
    expect(holeRefs(out.parsed)).toEqual(['1', '12', '2'])
  })
  it('a drawn line replaces the map line and a renumbered line of the same number', () => {
    const p = parsed()
    const edits = validateEdits({ version: 1, renumber: [{ id: `way/${lineIdOf(p, '3')}`, hole: 2 }], holeLines: [line(2, { par: 3 })] }, W)
    const out = applyEdits(p, edits)
    expect(holeRefs(out.parsed)).toEqual(['1', '2'])
    const drawn = [...out.parsed.ways.values()].find(w => w.tags.ref === '2')
    expect(drawn.tags).toEqual({ golf: 'hole', ref: '2', par: '3' })
    expect(drawn.nds.map(n => out.parsed.nodes.get(n))).toEqual([{ lon: -75, lat: 40 }, { lon: -75, lat: 40.003 }])
    expect(out.applied).toBe(2)
  })
  it('a drawn area is a closed way with its surface tags', () => {
    const out = applyEdits(parsed(), validateEdits({ version: 1, areas: [{ surface: 'water', points: sq }] }, W))
    const w = [...out.parsed.ways.values()].find(x => x.tags.natural === 'water')
    expect(w.nds).toHaveLength(4)
    expect(w.nds[0]).toBe(w.nds[3])
  })
  it('a drawn boundary replaces every golf-course outline', () => {
    const p = parseOsm(miniMap(['1'], { neighbour: true }))
    const out = applyEdits(p, validateEdits({ version: 1, boundary: sq }, W))
    const outlines = [...out.parsed.ways.values()].filter(w => w.tags.leisure === 'golf_course')
    expect(outlines).toHaveLength(1)
    expect(outlines[0].id).toMatch(/^e/)
    expect(out.applied).toBe(1)
  })
})
