import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { DEFAULT_COMPARE_PREFS, readComparePrefs } from './comparePrefs'

/** Demo bank (FAKE data): 01 FAKE Clean = M Comp · Ba GEQ · SVT. Spec §12, P5. */
const pill = () => document.querySelector('.pill.dirty')!.textContent
const level = () => screen.getByRole('slider', { name: 'Level' })
const compareBtn = () => document.querySelector('.compare-btn') as HTMLButtonElement
const status = () => document.querySelector('.statusline')!.textContent
const setMode = (v: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: v } })
/** M Comp Level 100 → 101 (block 1 of patch 01). */
const editLevel = () => fireEvent.keyDown(level(), { key: 'ArrowUp' })

beforeEach(() => {
  window.location.hash = '#/demo'
})
afterEach(() => {
  window.location.hash = ''
  localStorage.clear()
  vi.useRealTimers()
})

describe('compare with the saved version', () => {
  it('needs unsaved changes', () => {
    render(<App />)
    expect(compareBtn()).toBeDisabled()
    editLevel()
    expect(compareBtn()).toBeEnabled()
  })

  it('toggle: shows the saved values until clicked again; the changes are kept and editing is paused', () => {
    render(<App />)
    editLevel()
    fireEvent.click(compareBtn())
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'true')
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    expect(pill()).toBe('1 unsaved change')
    expect(status()).toMatch(/Comparing: showing the saved patch\. Your 1 change is kept/)
    fireEvent.keyDown(level(), { key: 'ArrowUp' }) // ignored: this is not the copy being edited
    fireEvent.keyDown(window, { key: 'b' })
    fireEvent.click(compareBtn())
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
    expect(pill()).toBe('1 unsaved change')
  })

  it('hold: saved only while the button is pressed (pointer or keyboard)', () => {
    render(<App />)
    editLevel()
    setMode('hold')
    fireEvent.pointerDown(compareBtn(), { button: 0, pointerId: 1 })
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    fireEvent.pointerUp(compareBtn(), { pointerId: 1 })
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
    fireEvent.click(compareBtn()) // a click does not latch in hold mode
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.keyDown(compareBtn(), { key: ' ' })
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    fireEvent.keyUp(compareBtn(), { key: ' ' })
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
  })

  it('auto: switches sides every N seconds (same time on each) until stopped', () => {
    vi.useFakeTimers()
    render(<App />)
    editLevel()
    setMode('auto:2')
    fireEvent.click(compareBtn())
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    act(() => void vi.advanceTimersByTime(1900))
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    act(() => void vi.advanceTimersByTime(200))
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
    expect(status()).toMatch(/Comparing \(auto, every 2 s\): your changes/)
    act(() => void vi.advanceTimersByTime(2000))
    expect(level()).toHaveAttribute('aria-valuetext', '100')
    fireEvent.click(compareBtn())
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
    act(() => void vi.advanceTimersByTime(5000))
    expect(level()).toHaveAttribute('aria-valuetext', '101 (on pedal: 100)')
  })

  it('scope Effect: only the selected effect goes back; unavailable for an effect without changes', () => {
    render(<App />)
    editLevel()
    fireEvent.click(screen.getByRole('button', { name: 'Ba GEQ' }))
    fireEvent.keyDown(screen.getByRole('slider', { name: '50Hz' }), { key: 'ArrowUp' })
    fireEvent.click(screen.getByRole('radio', { name: 'Effect' }))
    fireEvent.click(compareBtn())
    expect(screen.getByRole('slider', { name: '50Hz' })).toHaveAttribute('aria-valuetext', '0')
    expect(status()).toMatch(/saved settings of effect 2/)
    expect(document.querySelector('.blk .kv .chg')?.textContent).toMatch(/Level\s*101/) // M Comp stays as edited
    fireEvent.click(compareBtn())
    fireEvent.click(screen.getByRole('button', { name: 'SVT' }))
    expect(compareBtn()).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: 'Patch' }))
    expect(compareBtn()).toBeEnabled()
  })

  it('stops when leaving the patch, and Revert ends it', () => {
    render(<App />)
    editLevel()
    fireEvent.click(compareBtn())
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
    expect(pill()).toBe('No unsaved changes')
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true }) // the edit comes back
    fireEvent.click(compareBtn())
    fireEvent.click(screen.getByRole('button', { name: /^02\s*FAKE Drive/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Revert and open 02', hidden: true }))
    expect(document.querySelector('.now-num')!.textContent).toBe('02')
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
    expect(status()).not.toMatch(/Comparing/)
  })

  it('mode, seconds and scope are remembered for every patch; bad or missing storage falls back to defaults', () => {
    const { unmount } = render(<App />)
    setMode('auto:7')
    fireEvent.click(screen.getByRole('radio', { name: 'Effect' }))
    expect(readComparePrefs()).toEqual({ mode: 'auto', seconds: 7, scope: 'block' })
    unmount()
    render(<App />)
    expect(screen.getByRole('combobox', { name: 'Compare mode' })).toHaveValue('auto:7')
    expect(screen.getByRole('radio', { name: 'Effect' })).toHaveAttribute('aria-checked', 'true')
    localStorage.setItem('ms60b.compare', '{"mode":"x","seconds":99,"scope":3}')
    expect(readComparePrefs()).toEqual(DEFAULT_COMPARE_PREFS)
    localStorage.setItem('ms60b.compare', 'not json')
    expect(readComparePrefs()).toEqual(DEFAULT_COMPARE_PREFS)
  })
})

describe('compare with another patch (P6)', () => {
  const chain = () => Array.from(document.querySelectorAll('.blk .block-name')).map((b) => b.textContent)
  const setWith = (v: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Compare with' }), { target: { value: v } })

  it('toggle: shows the other patch until clicked again, with no unsaved changes needed', () => {
    render(<App />)
    expect(compareBtn()).toBeDisabled() // the saved version: nothing to compare yet
    setWith('1') // 02 FAKE Drive
    expect(compareBtn()).toBeEnabled()
    fireEvent.click(compareBtn())
    expect(compareBtn()).toHaveTextContent('02')
    expect(chain()).toEqual(['OptComp', 'BassDrive', 'Ba Chorus', 'Delay'])
    expect(status()).toMatch(/Comparing: showing 02 FAKE Drive\. Editing is paused\./)
    expect(document.querySelector('.now-text')!.textContent).toMatch(/^FAKE Clean/) // the header keeps the open patch
    expect(pill()).toBe('No unsaved changes')
    fireEvent.click(compareBtn())
    expect(chain()).toEqual(['M Comp', 'Ba GEQ', 'SVT'])
  })

  it('auto: alternates between this patch and the other by itself', () => {
    vi.useFakeTimers()
    render(<App />)
    setWith('1')
    setMode('auto:2')
    fireEvent.click(compareBtn())
    expect(chain()[0]).toBe('OptComp')
    act(() => vi.advanceTimersByTime(2000))
    expect(chain()[0]).toBe('M Comp')
    expect(status()).toMatch(/Comparing \(auto, every 2 s\): this patch, 01\./)
    act(() => vi.advanceTimersByTime(2000))
    expect(chain()[0]).toBe('OptComp')
    // Choosing another side ends it.
    setWith('saved')
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
    expect(chain()[0]).toBe('M Comp')
  })

  it('effect: only the selected effect takes the other patch’s settings; blocked when that patch lacks it', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('radio', { name: 'Effect' }))
    setWith('1') // 02 has no M Comp
    expect(compareBtn()).toBeDisabled()
    expect(compareBtn().title).toMatch(/02 FAKE Drive has no M Comp with other settings/)
    // 04 FAKE Verb (BassDrive at defaults, SVT, HD Hall) against 02 FAKE Drive (BassDrive with Gain 60, at position 2).
    fireEvent.click(screen.getByRole('button', { name: /^04\s*FAKE Verb/ }))
    fireEvent.click(Array.from(document.querySelectorAll('.blk .block-name')).find((b) => b.textContent === 'BassDrive') as HTMLElement)
    setWith('1')
    const gain = () => screen.getByRole('slider', { name: 'Gain' })
    expect(gain()).not.toHaveAttribute('aria-valuenow', '60')
    fireEvent.click(compareBtn())
    expect(gain()).toHaveAttribute('aria-valuenow', '60')
    expect(chain()).toEqual(['BassDrive', 'SVT', 'HD Hall']) // the rest of 04 stays
    expect(status()).toMatch(/showing the settings of effect 1 from 02 FAKE Drive/)
  })

  it('the side-by-side dialog puts the chosen patch in "Compare with"', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: /^Bank/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Compare this patch with/ }))
    const dlg = document.querySelector<HTMLElement>('dialog.compare-dialog')!
    fireEvent.change(dlg.querySelector('select')!, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Compare with 03', hidden: true }))
    expect(document.querySelector('dialog.compare-dialog')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Compare with' })).toHaveValue('2')
    expect(compareBtn()).toBeEnabled()
  })
})
