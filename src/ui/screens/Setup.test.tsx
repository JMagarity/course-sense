import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Setup } from './Setup'
import { defaultCarries } from '../../engine/player'
import { loadProfile } from '../../storage'

const carry = (club: string) => screen.getByLabelText(`${club} carry`) as HTMLInputElement
const setHcp = (v: string) => fireEvent.change(screen.getByLabelText(/handicap/i), { target: { value: v } })

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('Setup', () => {
  it('fills carries from the handicap defaults', () => {
    render(<Setup initial={null} onDone={() => {}} />)
    setHcp('18')
    expect(carry('7i').value).toBe(String(Math.round(defaultCarries(18)['7i'])))
  })

  it('stores an edited carry as an override and reports done', () => {
    const onDone = vi.fn()
    render(<Setup initial={null} onDone={onDone} />)
    setHcp('18')
    fireEvent.change(carry('7i'), { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    const p = loadProfile()!
    expect(p.handicap).toBe(18)
    expect(p.carryOverrides['7i']).toBe(150)
    expect(p.carryOverrides['6i']).toBeUndefined()
    expect(p.mode).toBe('real')
    expect(p.inBag).toContain('7i')
    expect(onDone).toHaveBeenCalled()
  })

  it('warns live when a club out-carries the one above it', () => {
    render(<Setup initial={null} onDone={() => {}} />)
    setHcp('18')
    fireEvent.change(carry('7i'), { target: { value: '300' } })
    expect(screen.getByRole('status').textContent).toMatch(/7i.*out of order/)
  })

  it('blank carry means default, clamps on save, and never stores NaN', () => {
    render(<Setup initial={null} onDone={() => {}} />)
    setHcp('18')
    fireEvent.change(carry('7i'), { target: { value: '' } })
    fireEvent.change(carry('8i'), { target: { value: '999' } })
    fireEvent.change(carry('9i'), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    const p = loadProfile()!
    expect(p.carryOverrides['7i']).toBeUndefined()
    expect(p.carryOverrides['9i']).toBeUndefined()
    expect(p.carryOverrides['8i']).toBe(350)
  })

  it('clamps handicap to 0-36 and honours the in/out toggle', () => {
    render(<Setup initial={null} onDone={() => {}} />)
    setHcp('80')
    fireEvent.click(screen.getByRole('checkbox', { name: /3W in bag/i }))
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    const p = loadProfile()!
    expect(p.handicap).toBe(36)
    expect(p.inBag).not.toContain('3W')
    expect(p.inBag).toContain('P')
  })

  it('loads an existing profile', () => {
    render(<Setup initial={{ handicap: 9, carryOverrides: { '7i': 140 }, inBag: ['D', '7i', 'P'], mode: 'learning' }} onDone={() => {}} />)
    expect(carry('7i').value).toBe('140')
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(loadProfile()!.mode).toBe('learning')
  })
})
