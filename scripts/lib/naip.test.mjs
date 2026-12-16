import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fetchNaip } from './naip.mjs'

const BBOX = [-75.17, 40.19, -75.15, 40.21]
const jpeg = () => new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'content-type': 'image/jpeg' } })
const base = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'naip-')), 'course')

describe('fetchNaip', () => {
  it('asks for the box in lon/lat, sized in its degree proportions (the service keeps pixels square in degrees and would otherwise widen the box), and caches the image with its box', async () => {
    const urls = []
    const b = base()
    const r = await fetchNaip(BBOX, b, { fetchFn: async u => { urls.push(String(u)); return jpeg() }, maxPx: 1000 })
    expect(r).toEqual({ file: `${b}.jpg`, bbox: BBOX, width: 1000, height: 1000 })
    const u = new URL(urls[0])
    expect(u.pathname).toBe('/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage')
    expect(u.searchParams.get('bbox')).toBe(BBOX.join(','))
    expect(u.searchParams.get('bboxSR')).toBe('4326')
    expect(u.searchParams.get('imageSR')).toBe('4326')
    expect(u.searchParams.get('size')).toBe('1000,1000')
    expect(JSON.parse(fs.readFileSync(`${b}.json`, 'utf8'))).toEqual({ bbox: BBOX, width: 1000, height: 1000 })
  })
  it('a second call for the same box reads the cache', async () => {
    const b = base()
    await fetchNaip(BBOX, b, { fetchFn: async () => jpeg() })
    let called = false
    const r = await fetchNaip(BBOX, b, { fetchFn: async () => { called = true; return jpeg() } })
    expect(called).toBe(false)
    expect(r.file).toBe(`${b}.jpg`)
  })
  it('a server error gives null and leaves no files', async () => {
    const b = base()
    expect(await fetchNaip(BBOX, b, { fetchFn: async () => new Response('no', { status: 500 }) })).toBeNull()
    expect(fs.existsSync(`${b}.jpg`)).toBe(false)
  })
  it('a service that never answers gives null after the timeout', async () => {
    const hang = (_u, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    expect(await fetchNaip(BBOX, base(), { fetchFn: hang, timeoutMs: 50 })).toBeNull()
  })
  it('an answer that is not an image gives null', async () => {
    const json = async () => new Response('{"error":{}}', { headers: { 'content-type': 'application/json' } })
    expect(await fetchNaip(BBOX, base(), { fetchFn: json })).toBeNull()
  })
  it('by default the longer side is 2500 px, which the service sends well inside its 45 s timeout', async () => {
    const urls = []
    await fetchNaip(BBOX, base(), { fetchFn: async u => { urls.push(String(u)); return jpeg() } })
    expect(new URL(urls[0]).searchParams.get('size')).toBe('2500,2500')
  })
})

describe('fetchNaip sizes', () => {
  it('a box twice as wide in degrees as tall asks for an image twice as wide in pixels', async () => {
    const urls = []
    await fetchNaip([-75.04, 40, -75, 40.02], base(), { fetchFn: async u => { urls.push(String(u)); return jpeg() }, maxPx: 1000 })
    expect(new URL(urls[0]).searchParams.get('size')).toBe('1000,500')
  })
})

describe('a damaged cache', () => {
  it('a cache file that is not JSON is fetched again instead of stopping the editor', async () => {
    const b = base()
    fs.writeFileSync(`${b}.jpg`, 'x'); fs.writeFileSync(`${b}.json`, '{ broken')
    let calls = 0
    const r = await fetchNaip(BBOX, b, { fetchFn: async () => { calls++; return jpeg() } })
    expect(calls).toBe(1)
    expect(r?.bbox).toEqual(BBOX)
  })
})
