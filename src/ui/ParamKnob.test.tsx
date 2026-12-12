import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CATALOG } from '../model/catalog'
import { ParamKnob } from './ParamKnob'
import { paramKind, paramScale, parseTyped } from './paramControl'

const effect = (n: string) => CATALOG.find((e) => e.name === n)!
const param = (e: string, p: string) => effect(e).params.find((x) => x.name === p)!
const FW = 2.1

describe('paramControl', () => {
  it('kind: two values → toggle, labels/cabinets → list, else number', () => {
    expect(paramKind(param('D Comp', 'ATTCK'), FW)).toBe('toggle')
    expect(paramKind(param('SVT', 'CAB'), FW)).toBe('list')
    expect(paramKind(param('D Comp', 'Level'), FW)).toBe('number')
  })
  it('parseTyped: exact label, else closest shown number', () => {
    const lvl = paramScale(param('D Comp', 'Level'), FW)
    expect(parseTyped(lvl, '120')).toBe(120)
    expect(parseTyped(lvl, '999')).toBe(150) // clamped to the range
    expect(parseTyped(lvl, 'abc')).toBeNull()
    const att = paramScale(param('D Comp', 'ATTCK'), FW)
    expect(parseTyped(att, 'fast')).toBe(1)
  })
})

describe('ParamKnob', () => {
  it('one click on the value lets you type it (found hard to discover in a real test); Enter applies, Escape cancels', () => {
    const onChange = vi.fn()
    render(<ParamKnob def={param('D Comp', 'Level')} raw={100} firmware={FW} onChange={onChange} />)
    const input = screen.getByRole('textbox', { name: 'Level (type a value)' }) as HTMLInputElement
    expect(input.value).toBe('100')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '120' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenCalledWith(120)
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenCalledTimes(1)
    // A form filler: set the value and leave the field.
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '80' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith(80)
    // Out of range or not a value: nothing is applied, and the field says why.
    for (const [typed, said] of [['999', /Level goes from 0 to 150: 999 was not applied/], ['abc', /"abc" is not a value of Level/]] as const) {
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: typed } })
      fireEvent.blur(input)
      expect(screen.getByRole('status').textContent).toMatch(said)
    }
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('Alt+click and Delete on the knob reset to the default; double-click does not (it hit the knob when meant for the value)', () => {
    const onChange = vi.fn()
    const def = param('D Comp', 'Level')
    render(<ParamKnob def={def} raw={140} firmware={FW} onChange={onChange} />)
    const knob = screen.getByRole('slider', { name: 'Level' })
    fireEvent.doubleClick(knob)
    fireEvent.pointerDown(knob, { altKey: true, pointerId: 1 })
    fireEvent.keyDown(knob, { key: 'Delete' })
    expect(onChange.mock.calls).toEqual([[def.def], [def.def]])
  })

  it('typing a digit on the focused knob goes to its value field, not to the editor shortcuts', () => {
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    render(<ParamKnob def={param('D Comp', 'Level')} raw={140} firmware={FW} onChange={() => {}} />)
    const knob = screen.getByRole('slider', { name: 'Level' })
    knob.focus()
    fireEvent.keyDown(knob, { key: '4' })
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Level (type a value)' }))
    expect(onKey).not.toHaveBeenCalled()
    window.removeEventListener('keydown', onKey)
  })

  it('a two-state parameter is a switch: click toggles', () => {
    const onChange = vi.fn()
    render(<ParamKnob def={param('D Comp', 'ATTCK')} raw={1} firmware={FW} onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch', { name: /ATTCK: Fast/ }))
    expect(onChange).toHaveBeenCalledWith(0)
  })

  it('a cabinet parameter is a drop-down of the firmware table', () => {
    const onChange = vi.fn()
    const def = param('SVT', 'CAB')
    const scale = paramScale(def, FW)
    render(<ParamKnob def={def} raw={scale.toRaw(0)} firmware={FW} onChange={onChange} />)
    const select = screen.getByRole('combobox', { name: /CAB/ })
    expect(select.querySelectorAll('option')).toHaveLength(scale.steps)
    fireEvent.change(select, { target: { value: '2' } })
    expect(onChange).toHaveBeenCalledWith(scale.toRaw(2))
  })
})

describe('parameter help', () => {
  it('shows the help as a tooltip and reads it to screen readers', () => {
    render(<ParamKnob def={param('D Comp', 'Level')} raw={100} firmware={FW} help="Output level of the effect." onChange={() => {}} />)
    const name = screen.getByLabelText('Level. Output level of the effect.')
    expect(name).toHaveAttribute('title', 'Level: Output level of the effect.')
  })
})

describe('list with a value it does not have', () => {
  it('shows the raw value ("? (6)"), not the first entry; a listed value still shows its label', () => {
    const cab = param('SVT', 'CAB')
    const { rerender } = render(<ParamKnob def={cab} raw={6} firmware={FW} onChange={() => {}} />)
    const sel = screen.getByRole('combobox', { name: 'CAB (list)' }) as HTMLSelectElement
    expect(sel.selectedOptions[0].textContent).toBe('? (6)')
    rerender(<ParamKnob def={cab} raw={16} firmware={FW} onChange={() => {}} />)
    expect(sel.selectedOptions[0].textContent).toBe('AG 8x10')
    expect(Array.from(sel.options).some((o) => o.textContent === '? (6)')).toBe(false)
  })
})
