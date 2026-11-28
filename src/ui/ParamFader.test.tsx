import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { CATALOG } from '../model/catalog'
import { ParamFader } from './ParamFader'
import { paramDisplay, zeroRaw } from './paramDisplay'

const effect = (n: string) => CATALOG.find((e) => e.name === n)!
const param = (e: string, p: string) => effect(e).params.find((x) => x.name === p)!
const FW = 2.1

afterEach(() => {
  window.location.hash = ''
})

describe('paramDisplay (spec P4)', () => {
  it('faders for the 7 bands and Level of both graphic EQs; knobs elsewhere (Ba PEQ included)', () => {
    for (const name of ['Ba GEQ', 'St Bs GEQ']) {
      const e = effect(name)
      expect(e.params.map((p) => p.name)).toEqual(['50Hz', '120Hz', '400Hz', '500Hz', '800Hz', '4.5kHz', '10kHz', 'Level'])
      expect(e.params.map((_, j) => paramDisplay(e.id, j))).toEqual(new Array(8).fill('fader'))
    }
    const peq = effect('Ba PEQ')
    expect(peq.params.map((_, j) => paramDisplay(peq.id, j))).toEqual(new Array(peq.params.length).fill('knob'))
  })
  it('zeroRaw: the 0 dB line of a band is the middle; Level starts at zero', () => {
    expect(zeroRaw(param('Ba GEQ', '50Hz'))).toBe(12)
    expect(zeroRaw(param('Ba GEQ', 'Level'))).toBeNull()
  })
})

describe('ParamFader', () => {
  it('a vertical slider with the knob gestures: arrows, Page Up, Home/End, Delete and double-click = default', () => {
    const onChange = vi.fn()
    render(<ParamFader def={param('Ba GEQ', '120Hz')} raw={15} firmware={FW} device={12} onChange={onChange} />)
    const f = screen.getByRole('slider', { name: '120Hz' })
    expect(f).toHaveAttribute('aria-orientation', 'vertical')
    expect(f).toHaveAttribute('aria-valuetext', '3 (on pedal: 0)')
    fireEvent.keyDown(f, { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith(16)
    fireEvent.keyDown(f, { key: 'PageDown' })
    expect(onChange).toHaveBeenLastCalledWith(13)
    fireEvent.keyDown(f, { key: 'End' })
    expect(onChange).toHaveBeenLastCalledWith(24)
    fireEvent.keyDown(f, { key: 'Delete' })
    expect(onChange).toHaveBeenLastCalledWith(12)
    fireEvent.doubleClick(f)
    expect(onChange).toHaveBeenCalledTimes(5)
  })

  it('dragging up by half the track from the middle reaches the top; the value can be typed', () => {
    const onChange = vi.fn()
    render(<ParamFader def={param('Ba GEQ', '50Hz')} raw={12} firmware={FW} onChange={onChange} />)
    const f = screen.getByRole('slider', { name: '50Hz' })
    fireEvent.pointerDown(f, { clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(f, { clientY: 40, pointerId: 1 }) // jsdom has no layout: the track counts as 120 px
    expect(onChange).toHaveBeenLastCalledWith(24)
    fireEvent.click(screen.getByRole('button', { name: /50Hz: 0\. Click to type a value/ }))
    const input = screen.getByRole('textbox', { name: /type a value/ })
    fireEvent.change(input, { target: { value: '-6' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(6)
  })

  it('in the editor, Ba GEQ shows 8 faders and an edit is marked against the pedal', () => {
    window.location.hash = '#/demo'
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Ba GEQ' }))
    const sliders = screen.getAllByRole('slider')
    expect(sliders).toHaveLength(8)
    sliders.forEach((s) => expect(s).toHaveAttribute('aria-orientation', 'vertical'))
    fireEvent.keyDown(screen.getByRole('slider', { name: '800Hz' }), { key: 'ArrowDown' })
    expect(screen.getByRole('slider', { name: '800Hz' })).toHaveAttribute('aria-valuetext', '-1 (on pedal: 0)')
    fireEvent.click(screen.getByRole('button', { name: 'M Comp' }))
    expect(screen.getAllByRole('slider')[0]).not.toHaveAttribute('aria-orientation')
  })
})
