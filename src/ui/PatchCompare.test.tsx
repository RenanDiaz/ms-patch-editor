import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from '../App'

/** Demo bank (FAKE data): 01 FAKE Clean = M Comp · Ba GEQ · SVT; 02 FAKE Drive = OptComp · BassDrive · Ba Chorus (off) · Delay. */
const openBank = () => fireEvent.click(screen.getByRole('button', { name: /^Bank/ }))
const openCompare = () => {
  openBank()
  fireEvent.click(screen.getByRole('menuitem', { name: /Compare this patch with/ }))
  const dlg = document.querySelector<HTMLElement>('dialog.compare-dialog')!
  expect(dlg.querySelector('h2')!.textContent).toBe('Compare 01 FAKE Clean with…')
  return dlg
}

beforeEach(() => {
  window.location.hash = '#/demo'
})
afterEach(() => {
  window.location.hash = ''
})

describe('compare two patches (Nancho Bass report, section 4)', () => {
  it('shows both chains side by side and says where they differ', () => {
    render(<App />)
    const dlg = openCompare()
    fireEvent.change(within(dlg).getByLabelText('Other patch'), { target: { value: '1' } })
    expect(within(dlg).getByRole('status', { hidden: true }).textContent).toBe('4 differences, in blocks 1, 2, 3, 4.')
    const heads = within(dlg).getAllByRole('columnheader', { hidden: true }).map((h) => h.textContent)
    expect(heads.slice(1)).toEqual(['01 FAKE Clean', '02 FAKE Drive'])
    const block1 = within(dlg).getByRole('rowheader', { name: /Block 1/, hidden: true }).closest('tr')!
    expect(block1.textContent).toMatch(/M Comp.*OptComp/)
    expect(block1).toHaveClass('diff')
    fireEvent.click(within(dlg).getByRole('button', { name: 'Close', hidden: true }))
    expect(document.querySelector('dialog.compare-dialog')).toBeNull()
  })

  it('a copy edited by one value: one difference, marked, and the unsaved change is said', () => {
    render(<App />)
    // Copy 01 to 05 (demo: only this page changes), then change one value of 01.
    openBank()
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy this patch to/ }))
    fireEvent.click(screen.getByRole('radio', { name: /^05 /, hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy to 05', hidden: true }))
    return screen.findByRole('button', { name: 'Close', hidden: true }).then((close) => {
      fireEvent.click(close)
      const block = Array.from(document.querySelectorAll('.blk:not(.empty)')).find((s) => s.querySelector('.block-name')?.textContent === 'M Comp')!
      fireEvent.click(block.querySelector('.block-name')!)
      fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowUp' })
      const dlg = openCompare()
      fireEvent.change(within(dlg).getByLabelText('Other patch'), { target: { value: '4' } })
      expect(within(dlg).getByRole('status', { hidden: true }).textContent).toBe('1 difference, in block 1 · M Comp. Same name.')
      expect(within(dlg).getByText(/Includes unsaved changes of 01/)).toBeInTheDocument()
      expect(dlg.querySelectorAll('tr.diff').length).toBe(1)
      // Only differences: the one parameter row, under its block.
      fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Only differences', hidden: true }))
      const rows = Array.from(dlg.querySelectorAll('tbody tr')).map((r) => r.querySelector('th')!.textContent)
      expect(rows.length).toBe(2)
      expect(rows[0]).toBe('Block 1')
    })
  })
})
