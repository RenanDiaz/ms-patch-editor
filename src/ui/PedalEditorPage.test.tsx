import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import cap from '../protocol/__fixtures__/ms60b-bank-2026-11-10-fw2.10.json'
import os50gBank from '../protocol/__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import { isAllowedReadMessage } from '../protocol/messages'
import { decodePatch60B } from '../protocol/patch60b'
import { fakePedal } from '../test/fakePedal'
import { PedalEditorPage } from './PedalEditorPage'
import { readPending } from './pendingRestore'

/*
 * Simulated pedal (src/test/fakePedal.ts): starts from the real capture, keeps
 * the edit buffer when leaving a patch, 0x31 only on effects 1-3.
 * Active patch at start: 28 "D Std Fuzz" (BassDrive, BaFzSmile, PitchSHFT, RackComp).
 */
const fast = { gapMs: 0, timeoutMs: 50, sleep: () => Promise.resolve(), now: () => 0 }
const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))
const original = cap.patches.map(bytes)
const active = cap.originalProgram
const nameOf = (i: number) => decodePatch60B(original[i]).name
const writes = (sent: number[][]) => sent.filter((m) => !isAllowedReadMessage(m))

afterEach(() => localStorage.clear())

async function connected(opts: { live?: boolean; pedal?: ReturnType<typeof fakePedal> } = {}) {
  const pedal = opts.pedal ?? fakePedal()
  const view = render(
    <PedalEditorPage
      sessionOptions={fast}
      liveDefault={opts.live ?? true}
      connect={async () => ({ transport: pedal.transport, inputName: 'ZOOM MS Series', outputName: 'ZOOM MS Series' })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await screen.findByText(/MS-60B · firmware 2.10 · USB/)
  pedal.sent.length = 0
  return { pedal, view }
}

/** First knob of effect 1 (BassDrive); the app opens the patch on the pedal's selected effect, so select it first. */
const firstKnob = () => {
  const b = screen.getAllByRole('button', { name: 'BassDrive' }).find((x) => x.classList.contains('block-name'))!
  if (!screen.queryByLabelText('Block 1')) fireEvent.click(b)
  return screen.getAllByRole('slider')[0]
}
/** The "N unsaved changes" pill shows a number (vs "No unsaved changes"). */
const dirtyShown = () => /^\d+ unsaved/.test(document.querySelector('.pill.dirty')?.textContent ?? '')
const openBankMenu = () => fireEvent.click(screen.getByRole('button', { name: /^Bank/ }))
const settle = () => act(() => new Promise((r) => setTimeout(r, 150)))

describe('live listening (simulated pedal)', () => {
  it('a knob on effect 1 is sent with 0x31 to the buffer; the slot memory is untouched', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' }) // BassDrive Gain 14 → 15
    await waitFor(() => expect(writes(pedal.sent)).toEqual([[0xf0, 0x52, 0x00, 0x5f, 0x31, 0, 2, 15, 0, 0xf7]]))
    expect(decodePatch60B(pedal.buffer).effects[0].params[0]).toBe(15)
    expect(pedal.memory[active]).toEqual(original[active])
    expect(readPending()?.slot).toBe(active)
  })

  it('bypass is sent as a whole patch (0x28)', async () => {
    const { pedal } = await connected()
    fireEvent.click(screen.getByRole('button', { name: /BassDrive: on/ }))
    await waitFor(() => expect(writes(pedal.sent).map((m) => m[4])).toEqual([0x28]))
    expect(decodePatch60B(pedal.buffer).effects[0].on).toBe(false)
  })

  it('switching patch and discarding restores the original before leaving', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^06\\s*${nameOf(5)}`) }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revert and open 06', hidden: true }))
    await waitFor(() => expect(pedal.program).toBe(5))
    await waitFor(() => expect(readPending()).toBeNull())
    expect(pedal.memory[active]).toEqual(original[active])
  })

  it('Save writes the edited patch with Store and leaves it clean', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(screen.getByRole('button', { name: /^Save to/ })).toBeEnabled())
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Save to/ }))
    await waitFor(() => expect(dirtyShown()).toBe(false))
    expect(decodePatch60B(pedal.memory[active]).effects[0].params[0]).toBe(15)
    expect(writes(pedal.sent).map((m) => m[4])).toContain(0x32)
    expect(readPending()).toBeNull()
  })

  it('Revert puts the original back in the buffer', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
    await waitFor(() => expect(dirtyShown()).toBe(false))
    expect(pedal.buffer).toEqual(original[active])
    expect(readPending()).toBeNull()
  })

  it('changing patch on the pedal: the app follows and restores the slot left behind, keeping the edit unsaved', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    act(() => pedal.selectOnPedal(5)) // the pedal keeps the edited buffer in slot 28
    expect(decodePatch60B(pedal.memory[active]).effects[0].params[0]).toBe(15)
    await waitFor(() => expect(pedal.memory[active]).toEqual(original[active]))
    await waitFor(() => expect(pedal.program).toBe(5))
    expect(screen.getAllByText(nameOf(5)).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('unsaved changes')).toBeInTheDocument() // 28 still edited in the app
  })

  it('a knob turned on the pedal becomes part of the edit', async () => {
    const { pedal } = await connected()
    const edited = Array.from(original[active])
    const d = decodePatch60B(edited)
    const { encodePatch60B } = await import('../protocol/patch60b')
    const next = Array.from(
      encodePatch60B(edited, { name: d.name, effects: d.effects.slice(0, d.maxFx).map((e, i) => (i === 0 ? { ...e, params: e.params.map((v, j) => (j === 0 ? 3 : v)) } : e)) }),
    )
    act(() => pedal.turnKnob(0, 2, 3, next))
    await waitFor(() => expect(firstKnob()).toHaveAttribute('aria-valuenow', '3'), { timeout: 2000 })
    expect(dirtyShown()).toBe(true)
  })

  it('switching live off puts the original back in the buffer', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    await waitFor(() => expect(pedal.buffer).toEqual(original[active]))
    expect(dirtyShown()).toBe(true)
  })

  it('after an abrupt close with live changes, the next connection offers to restore the slot', async () => {
    const pedal = fakePedal()
    const first = await connected({ pedal })
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(readPending()?.slot).toBe(active))
    first.view.unmount()
    act(() => pedal.selectOnPedal(5)) // nobody restores: slot 28 keeps the edit
    await connected({ pedal })
    expect(await screen.findByText(/may still hold unsaved live edits/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restore the original', hidden: true }))
    await waitFor(() => expect(pedal.memory[active]).toEqual(original[active]))
    await waitFor(() => expect(readPending()).toBeNull())
  })
})

describe('pedal selection (simulated)', () => {
  it('opens the patch on the effect the pedal has selected', async () => {
    await connected()
    const focus = decodePatch60B(original[active]).focus
    expect(screen.getByLabelText(`Block ${focus + 1}`)).toBeInTheDocument()
  })

  it('a change made on the pedal that it does not announce is picked up by re-reading its buffer', async () => {
    const { pedal } = await connected()
    const d = decodePatch60B(pedal.buffer)
    const { encodePatch60B } = await import('../protocol/patch60b')
    // Effect 4 switched on/off on the pedal: no 0x31 is emitted.
    const edited = Array.from(encodePatch60B(pedal.buffer, { name: d.name, effects: d.effects.slice(0, d.maxFx).map((e, i) => (i === 3 ? { ...e, on: !e.on } : e)) }))
    pedal.silentEdit(edited)
    pedal.sent.length = 0
    await waitFor(() => expect(dirtyShown()).toBe(true), { timeout: 3000 })
    expect(screen.getByRole('button', { name: /RackComp: (on|bypassed)/ })).toHaveAttribute('aria-pressed', String(!d.effects[3].on))
  })
})

describe('rename on the pedal (simulated)', () => {
  it('live: the new name goes to the buffer as a 0x28; Save keeps it', async () => {
    const { pedal } = await connected()
    fireEvent.click(screen.getByRole('button', { name: nameOf(active) }))
    const input = screen.getByRole('textbox', { name: 'Patch name' })
    fireEvent.change(input, { target: { value: 'Mi Fuzz' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(decodePatch60B(pedal.buffer).name).toBe('Mi Fuzz'))
    expect(writes(pedal.sent).map((m) => m[4])).toEqual([0x28])
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Save to/ }))
    await waitFor(() => expect(dirtyShown()).toBe(false))
    expect(decodePatch60B(pedal.memory[active]).name).toBe('Mi Fuzz')
  })
})

describe('bank backup and restore (simulated pedal)', () => {
  const mockDownloads = () => {
    const texts: string[] = []
    const blobs = new Map<string, Blob>()
    let n = 0
    URL.createObjectURL = (b: Blob) => {
      const u = `blob:${n++}`
      blobs.set(u, b)
      void b.text().then((t) => texts.push(t))
      return u
    }
    URL.revokeObjectURL = () => {}
    HTMLAnchorElement.prototype.click = function () {}
    return texts
  }

  it('Back up bank re-reads the pedal and downloads a backup file of what it holds', async () => {
    const texts = mockDownloads()
    const { pedal } = await connected()
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Back up bank/ }))
    await waitFor(() => expect(texts).toHaveLength(1))
    const { parseBackupJson } = await import('../protocol/backupFile')
    expect(parseBackupJson(texts[0]).patches).toEqual(pedal.memory)
    expect(writes(pedal.sent)).toEqual([])
  })

  it('after a backup message, saving still shows "Saved to NN ✓" (found on the pedal)', async () => {
    const texts = mockDownloads()
    await connected()
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Back up bank/ }))
    await waitFor(() => expect(texts).toHaveLength(1))
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await settle()
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    expect(await screen.findByText(`Saved to ${String(active + 1).padStart(2, '0')} ✓`)).toBeInTheDocument()
  })

  it('Copy this patch to… writes the open patch into the chosen slot, checks it and returns (found missing in a real test)', async () => {
    const { pedal } = await connected()
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy this patch to/ }))
    const dialog = await screen.findByRole('dialog', { hidden: true })
    fireEvent.click(within(dialog).getAllByRole('radio', { hidden: true })[33]) // slot 35 (the list skips the open patch 28)
    expect(dialog.textContent).toMatch(/35 .* will be replaced by/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy to 35', hidden: true }))
    await waitFor(() => expect(within(dialog).getByText(/Copied to 35 and checked on the pedal/)).toBeInTheDocument())
    expect(pedal.memory[34]).toEqual(original[active])
    expect(pedal.memory[active]).toEqual(original[active])
    expect(writes(pedal.sent).filter((m) => m[4] === 0x32).map((m) => m[8])).toEqual([34])
    expect(pedal.program).toBe(active)
  })

  it('Swap this patch with… trades two slots on the pedal', async () => {
    const { pedal } = await connected()
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Swap this patch with/ }))
    const dialog = await screen.findByRole('dialog', { hidden: true })
    const radio = within(dialog).getAllByRole('radio', { hidden: true })[0] // slot 01
    expect(radio.getAttribute('aria-label')).toMatch(/^01 /)
    fireEvent.click(radio)
    const title = within(dialog).getByRole('heading', { hidden: true }).textContent
    const summary = dialog.querySelector('.transfer-preview')!.textContent
    fireEvent.click(within(dialog).getByRole('button', { name: 'Swap with 01', hidden: true }))
    // While writing: the title and summary keep what was asked, Cancel is off, and the status says what is written.
    expect(within(dialog).getByText('Swapping 28 and 01…')).toBeInTheDocument()
    expect((within(dialog).getByRole('button', { name: 'Cancel', hidden: true }) as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(within(dialog).getByText(/Swapped 28 and 01, both checked/)).toBeInTheDocument())
    expect(title).toMatch(/^Swap 28 “.*” with…$/)
    expect(within(dialog).getByRole('heading', { hidden: true }).textContent).toBe('Swap 28 and 01')
    expect(summary).not.toMatch(/gets “(.*)” and .* gets “\1”/)
    expect(pedal.memory[0]).toEqual(original[active])
    expect(pedal.memory[active]).toEqual(original[0])
  })

  it('Restore bank writes only the chosen slots that differ, verifies them and returns to the active patch', async () => {
    mockDownloads()
    const { pedal } = await connected()
    const backup = { ...cap, patches: cap.patches.map((h, i) => (i === 32 ? cap.patches[6] : i === 10 ? cap.patches[7] : h)) }
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' })] } })
    const dialog = await screen.findByRole('dialog', { hidden: true })
    expect(dialog.textContent).toMatch(/33.*Empty.*Octaver/)
    expect(dialog.textContent).toMatch(/11.*Phase/)
    // Keep slot 11 as it is: write only 33.
    fireEvent.click(within(dialog).getAllByRole('checkbox', { hidden: true })[0]) // slot 11 is listed first
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 patch/, hidden: true }))
    await waitFor(() => expect(screen.getByText(/1 of 1 patches restored and checked/)).toBeInTheDocument())
    expect(pedal.memory[32]).toEqual(original[6])
    expect(pedal.memory[10]).toEqual(original[10])
    expect(writes(pedal.sent).filter((m) => m[4] === 0x32).map((m) => m[8])).toEqual([32])
    expect(pedal.program).toBe(active)
  })

  it('after saving and then restoring the active patch, no false "unsaved changes" note is left behind', async () => {
    mockDownloads()
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Save to/ }))
    await waitFor(() => expect(dirtyShown()).toBe(false))
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(cap)], 'orig.json', { type: 'application/json' })] } })
    const dialog = await screen.findByRole('dialog', { hidden: true })
    fireEvent.click(within(dialog).getByRole('button', { name: /Restore 1 patch/, hidden: true }))
    await waitFor(() => expect(within(dialog).getByText(/1 of 1 patches restored/)).toBeInTheDocument())
    expect(pedal.memory[active]).toEqual(original[active])
    await act(() => new Promise((r) => setTimeout(r, 1300))) // let the buffer poll run
    expect(readPending()).toBeNull()
    expect(dirtyShown()).toBe(false)
  })

  it('refuses to back up or restore while there are unsaved changes', async () => {
    mockDownloads()
    const { pedal } = await connected({ live: false })
    fireEvent.click(screen.getByRole('button', { name: /BassDrive: on/ }))
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Back up bank/ }))
    expect(await screen.findByText(/Save or revert the patches/)).toBeInTheDocument()
    expect(writes(pedal.sent)).toEqual([])
  })
})

describe('live listening off (simulated pedal)', () => {
  it('sends nothing while editing; a knob turned on the pedal with unsaved changes is a conflict', async () => {
    const { pedal } = await connected({ live: false })
    fireEvent.click(screen.getByRole('button', { name: /BassDrive: on/ }))
    await settle()
    expect(writes(pedal.sent)).toEqual([])
    act(() => pedal.turnKnob(0, 2, 10))
    expect(await screen.findByText(/Patch 28 was changed on the pedal/, {}, { timeout: 2000 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Use the pedal's version", hidden: true }))
    await waitFor(() => expect(dirtyShown()).toBe(false))
  })

  it('a patch change on the pedal is shown in the header, the app stays', async () => {
    const { pedal } = await connected({ live: false })
    act(() => pedal.selectOnPedal(4))
    expect(await screen.findByText((_, el) => !!el?.classList.contains('now-sub') && /The pedal is on 05/.test(el.textContent ?? ''))).toBeInTheDocument()
    expect(screen.getAllByText(nameOf(active)).length).toBeGreaterThan(0)
  })
})


describe('compare with the saved version (simulated pedal, spec P5)', () => {
  const compareBtn = () => document.querySelector('.compare-btn') as HTMLButtonElement
  const gain = () => decodePatch60B(pedal0!.buffer).effects[0].params[0]
  let pedal0: ReturnType<typeof fakePedal> | null = null

  it('Live on, toggle: the saved value plays, then the edit again; nothing is stored and the edit is kept', async () => {
    const { pedal } = await connected()
    pedal0 = pedal
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' }) // Gain 14 → 15
    await waitFor(() => expect(gain()).toBe(15))
    fireEvent.click(compareBtn())
    await waitFor(() => expect(pedal.buffer).toEqual(original[active]))
    expect(firstKnob()).toHaveAttribute('aria-valuenow', '14')
    expect(dirtyShown()).toBe(true)
    await waitFor(() => expect(readPending()).toBeNull()) // the buffer is the original: nothing to restore after a crash
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(15))
    expect(firstKnob()).toHaveAttribute('aria-valuenow', '15')
    // Same path as an edit: 0x31 only, each as its own approved write; no Send Patch, no Store.
    expect(writes(pedal.sent).map((m) => [m[4], m[7]])).toEqual([[0x31, 15], [0x31, 14], [0x31, 15]])
    expect(pedal.memory[active]).toEqual(original[active])
    expect(readPending()?.slot).toBe(active)
  })

  it('Live on, hold: saved while pressed, the edit again on release', async () => {
    const { pedal } = await connected()
    pedal0 = pedal
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(gain()).toBe(15))
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: 'hold' } })
    fireEvent.pointerDown(compareBtn(), { button: 0, pointerId: 1 })
    await waitFor(() => expect(gain()).toBe(14))
    fireEvent.pointerUp(compareBtn(), { pointerId: 1 })
    await waitFor(() => expect(gain()).toBe(15))
  })

  it('Live on: a knob turned on the pedal while comparing does not replace the edits', async () => {
    const { pedal } = await connected()
    pedal0 = pedal
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(gain()).toBe(15))
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(14))
    const d = decodePatch60B(original[active])
    const { encodePatch60B } = await import('../protocol/patch60b')
    const next = Array.from(
      encodePatch60B(original[active], { name: d.name, effects: d.effects.slice(0, d.maxFx).map((e, i) => (i === 0 ? { ...e, params: e.params.map((v, j) => (j === 0 ? 3 : v)) } : e)) }),
    )
    act(() => pedal.turnKnob(0, 2, 3, next))
    await act(() => new Promise((r) => setTimeout(r, 900)))
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(15))
    expect(firstKnob()).toHaveAttribute('aria-valuenow', '15')
  })

  it('Live on, auto: the pedal alternates between saved and edited by itself; stopping leaves the edit; nothing is stored', async () => {
    const { pedal } = await connected()
    pedal0 = pedal
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(gain()).toBe(15))
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: 'auto:1' } })
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(14))
    await waitFor(() => expect(gain()).toBe(15), { timeout: 2000 })
    await waitFor(() => expect(gain()).toBe(14), { timeout: 2000 })
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(15))
    const n = writes(pedal.sent).length
    await act(() => new Promise((r) => setTimeout(r, 1300)))
    expect(writes(pedal.sent)).toHaveLength(n) // stopped: the timer sends nothing more
    expect(writes(pedal.sent).every((m) => m[4] === 0x31)).toBe(true)
    expect(pedal.memory[active]).toEqual(original[active])
    expect(dirtyShown()).toBe(true)
  })

  it('Live on, auto: leaving the patch stops the timer and the slot stays as it was', async () => {
    const { pedal } = await connected()
    pedal0 = pedal
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(gain()).toBe(15))
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: 'auto:1' } })
    fireEvent.click(compareBtn())
    await waitFor(() => expect(gain()).toBe(14))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^06\\s*${nameOf(5)}`) }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revert and open 06', hidden: true }))
    await waitFor(() => expect(pedal.program).toBe(5))
    const n = writes(pedal.sent).length
    await act(() => new Promise((r) => setTimeout(r, 1300)))
    expect(writes(pedal.sent)).toHaveLength(n)
    expect(pedal.memory[active]).toEqual(original[active])
    expect(pedal.buffer).toEqual(original[5])
  })

  it('Live off: comparing (auto included) only changes what is shown; nothing is sent', async () => {
    const { pedal } = await connected({ live: false })
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    fireEvent.click(compareBtn())
    expect(firstKnob()).toHaveAttribute('aria-valuenow', '14')
    expect(document.querySelector('.statusline')!.textContent).toMatch(/Live is off, so the sound of the pedal does not change/)
    fireEvent.click(compareBtn())
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: 'auto:1' } })
    fireEvent.click(compareBtn())
    await act(() => new Promise((r) => setTimeout(r, 1200)))
    expect(firstKnob()).toHaveAttribute('aria-valuenow', '15')
    await settle()
    expect(writes(pedal.sent)).toEqual([])
    // Turning Live on or off ends a comparison in progress.
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    await waitFor(() => expect(decodePatch60B(pedal.buffer).effects[0].params[0]).toBe(15))
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
    await act(() => new Promise((r) => setTimeout(r, 1200)))
    expect(writes(pedal.sent).filter((m) => m[4] === 0x31)).toHaveLength(1)
  })

  it('Live on: leaving the patch while comparing leaves the slot as it was', async () => {
    const { pedal } = await connected()
    fireEvent.keyDown(firstKnob(), { key: 'ArrowUp' })
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    fireEvent.click(compareBtn())
    await waitFor(() => expect(pedal.buffer).toEqual(original[active]))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^06\\s*${nameOf(5)}`) }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revert and open 06', hidden: true }))
    await waitFor(() => expect(pedal.program).toBe(5))
    expect(pedal.memory[active]).toEqual(original[active])
    expect(compareBtn()).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('PedalEditorPage on the custom OS50G firmware (3.10)', () => {
  const open = async (pedal: ReturnType<typeof fakePedal>) => {
    render(
      <PedalEditorPage
        sessionOptions={fast}
        connect={async () => ({ transport: pedal.transport, inputName: 'ZOOM MS Series', outputName: 'ZOOM MS Series' })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(/MS-60B · firmware 3.10 · custom MS-50G OS · USB/)
    pedal.sent.length = 0
  }
  const saveButton = () => screen.getAllByRole('button').find((b) => b.textContent?.trim().startsWith('Save'))! as HTMLButtonElement
  const editFirstKnob = async () => {
    fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowUp' })
    await screen.findByText(/1 unsaved change/)
  }

  it('opens with 6 blocks and Live on; a knob of slots 1-3 goes live with 0x31', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    expect(screen.getByRole('region', { name: 'Effect chain' }).querySelectorAll(':scope > .blk').length).toBe(6)
    const liveBtn = screen.getByRole('button', { name: /Live/ }) as HTMLButtonElement
    expect(liveBtn.disabled).toBe(false)
    expect(liveBtn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }))
    for (const name of [/Copy this patch to/, /Swap this patch with/, /Restore bank from file/]) {
      expect((screen.getByRole('menuitem', { name }) as HTMLButtonElement).disabled).toBe(false)
    }
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }))
    await editFirstKnob()
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    const [m] = writes(pedal.sent)
    expect([m[4], m[5], m[6], m.length]).toEqual([0x31, 0, 2, 10])
  })

  it('Live: a knob of slot 4 sends the whole patch (0x28, 146 bytes) and waits until the pedal has loaded it', async () => {
    const pedal = fakePedal({ firmware: 'os50g', loadPolls: 2 })
    await open(pedal)
    fireEvent.keyDown(window, { key: '4' })
    await editFirstKnob()
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    const [m] = writes(pedal.sent)
    expect([m[4], m.length]).toEqual([0x28, 146])
    await waitFor(() => expect(pedal.buffer).toEqual(m))
    // It read the buffer until it matched (2 old answers first), and kept the edit (no conflict, still 1 change).
    await act(async () => new Promise((r) => setTimeout(r, 1300)))
    expect(screen.getByText(/1 unsaved change/)).toBeTruthy()
    expect(writes(pedal.sent).length).toBe(1)
  })

  it('Live: leaving the patch without saving puts the original back before switching', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    const start = pedal.program
    const original = pedal.memory[start].slice()
    await editFirstKnob()
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${String(start + 2).padStart(2, '0')}\\s`) }))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`Revert and open ${String(start + 2).padStart(2, '0')}`), hidden: true }))
    await waitFor(() => expect(pedal.program).toBe(start + 1))
    const w = writes(pedal.sent)
    expect(w.at(-1)).toEqual(original)
    expect(pedal.memory[start]).toEqual(original)
  })

  it('Save on a patch with a chain of 6: 0x28, waits for the edit buffer, 0x32, read back', async () => {
    const pedal = fakePedal({ firmware: 'os50g', loadPolls: 1 }) // starts on patch 34, chain of 6
    await open(pedal)
    await editFirstKnob()
    expect(saveButton().disabled).toBe(false)
    fireEvent.click(saveButton())
    await screen.findByText(/Saved to 34 ✓/)
    const w = writes(pedal.sent)
    expect(w.map((m) => m[4])).toEqual([0x28, 0x32])
    expect(w[0].length).toBe(146)
    expect(pedal.memory[33]).toEqual(w[0])
    expect(screen.getByText(/No unsaved changes/)).toBeTruthy()
  })

  it('Save and Live are blocked on a patch whose chain on the pedal is not 6', async () => {
    const pedal = fakePedal({ firmware: 'os50g', current: 1 }) // patch 2: Ba GEQ, chain of 1
    await open(pedal)
    await editFirstKnob()
    expect(await screen.findByText(/Live: on the pedal this patch has a chain of 1 slot/)).toBeTruthy()
    expect(saveButton().disabled).toBe(true)
    expect(screen.getByText(/has a chain of 1 slot\./)).toBeTruthy()
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    expect(writes(pedal.sent)).toEqual([])
  })

  const bank50 = os50gBank.patches.map(bytes)
  const START = 33 // fakePedal os50g starts on patch 34, a chain of 6
  const copyTo = async (radio: number, label: string) => {
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy this patch to/ }))
    const dialog = await screen.findByRole('dialog', { hidden: true })
    fireEvent.click(within(dialog).getAllByRole('radio', { hidden: true })[radio])
    fireEvent.click(within(dialog).getByRole('button', { name: `Copy to ${label}`, hidden: true }))
    return dialog
  }

  it('Copy to a patch with a chain of 6: validated write (0x28, wait, 0x32), checked, back to the open patch', async () => {
    const pedal = fakePedal({ firmware: 'os50g', loadPolls: 1 })
    await open(pedal)
    const dialog = await copyTo(5, '06') // slot 06, a chain of 6
    await waitFor(() => expect(within(dialog).getByText(/Copied to 06 and checked on the pedal/)).toBeInTheDocument())
    expect(pedal.memory[5]).toEqual(bank50[START])
    expect(writes(pedal.sent).map((m) => [m[4], m.length])).toEqual([[0x28, 146], [0x32, 15]])
    expect(pedal.program).toBe(START)
  })

  it('Copy to a patch whose chain is not 6 is refused, sending nothing', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    const dialog = await copyTo(1, '02') // slot 02, a chain of 1
    await waitFor(() => expect(dialog.textContent).toMatch(/chain of 1 slot\./))
    expect(writes(pedal.sent)).toEqual([])
    expect(pedal.memory[1]).toEqual(bank50[1])
  })

  it('Restore from a 3.10 backup writes chains of 6, refuses the rest; a factory backup is refused', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    const backup = { format: 'ms60b-capture/1', patches: os50gBank.patches.map((h, i) => (i === 10 ? os50gBank.patches[16] : i === 1 ? os50gBank.patches[5] : h)) }
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' })] } })
    const dialog = await screen.findByRole('dialog', { hidden: true })
    fireEvent.click(screen.getByRole('button', { name: /Restore 2 patches/, hidden: true }))
    await waitFor(() => expect(dialog.textContent).toMatch(/1 of 2 patches restored/))
    expect(dialog.textContent).toMatch(/chain of 1 slot\./)
    expect(pedal.memory[10]).toEqual(bank50[16])
    expect(pedal.memory[1]).toEqual(bank50[1])
    expect(writes(pedal.sent).filter((m) => m[4] === 0x32).map((m) => m[8])).toEqual([10])
    expect(pedal.program).toBe(START)
    fireEvent.keyDown(dialog, { key: 'Escape' })
  })

  it('a backup of the factory firmware cannot be restored on the 3.10', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(cap)], 'b.json', { type: 'application/json' })] } })
    expect(await screen.findByText(/backup is for the factory MS-60B firmware/)).toBeInTheDocument()
    expect(writes(pedal.sent)).toEqual([])
  })

  it('Live: comparing with another patch sends it over this slot’s 146 bytes, padded to 6, and puts the original back', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    await open(pedal)
    const start = pedal.program!
    const other = (start + 1) % 50
    const original = pedal.memory[start].slice()
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare with' }), { target: { value: String(other) } })
    fireEvent.click(document.querySelector('.compare-btn') as HTMLButtonElement)
    await waitFor(() => expect(writes(pedal.sent).length).toBe(1))
    const [m] = writes(pedal.sent)
    expect([m[4], m.length]).toEqual([0x28, 146])
    const { decodePatchOS50G } = await import('../protocol/patchOS50G')
    const live = decodePatchOS50G(m)
    const theirs = decodePatchOS50G(pedal.memory[other])
    expect(live.maxFx).toBe(6)
    expect(live.name).toBe(theirs.name)
    expect(live.effects.slice(0, theirs.maxFx).map((e) => [e.id, e.on, ...e.params])).toEqual(
      theirs.effects.slice(0, theirs.maxFx).map((e) => [e.id, e.on, ...e.params]),
    )
    fireEvent.click(document.querySelector('.compare-btn') as HTMLButtonElement)
    await waitFor(() => expect(writes(pedal.sent).length).toBe(2))
    await waitFor(() => expect(pedal.buffer).toEqual(original))
    expect(pedal.memory[start]).toEqual(original)
    expect(writes(pedal.sent).every((w) => w[4] === 0x28)).toBe(true)
  })
})

describe('compare two patches (simulated pedal)', () => {
  it('is read only: with Live on, opening it and choosing patches writes nothing to the pedal', async () => {
    const { pedal } = await connected({ live: true })
    openBankMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Compare this patch with/ }))
    const dlg = document.querySelector<HTMLElement>('dialog.compare-dialog')!
    for (const v of ['0', '5', '33']) fireEvent.change(within(dlg).getByLabelText('Other patch'), { target: { value: v } })
    fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Only differences', hidden: true }))
    await settle()
    // Only the usual reads (the app polls the current program); no write of any kind.
    expect(writes(pedal.sent)).toEqual([])
    expect(within(dlg).getByRole('columnheader', { name: `34 ${nameOf(33)}`, hidden: true })).toBeTruthy()
  })
})

describe('compare with another patch (simulated pedal, P6)', () => {
  const compareBtn = () => document.querySelector('.compare-btn') as HTMLButtonElement
  const other = 5 // 06
  const ids = (raw: ArrayLike<number>) => {
    const d = decodePatch60B(raw)
    return { name: d.name, effects: d.effects.slice(0, d.maxFx).map((e) => [e.id, e.on, ...e.params]) }
  }

  it('Live on, toggle: the other patch plays in this patch’s buffer, then this patch again; nothing is stored', async () => {
    const { pedal } = await connected()
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare with' }), { target: { value: String(other) } })
    fireEvent.click(compareBtn())
    await waitFor(() => expect(ids(pedal.buffer)).toEqual(ids(original[other])))
    expect(pedal.program).toBe(active) // no Program Change: the open patch's buffer plays the other one
    expect(readPending()?.slot).toBe(active)
    fireEvent.click(compareBtn())
    await waitFor(() => expect(pedal.buffer).toEqual(original[active]))
    await waitFor(() => expect(readPending()).toBeNull())
    // Only Send Patch to the buffer (0x28), one per switch; never Store (0x32).
    expect(writes(pedal.sent).map((m) => m[4])).toEqual([0x28, 0x28])
    expect(pedal.memory).toEqual(original)
    expect(dirtyShown()).toBe(false)
  })

  it('Live on, auto: alternates by itself; leaving the patch stops it and the slot stays as it was', async () => {
    const { pedal } = await connected()
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare with' }), { target: { value: String(other) } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare mode' }), { target: { value: 'auto:1' } })
    fireEvent.click(compareBtn())
    await waitFor(() => expect(ids(pedal.buffer)).toEqual(ids(original[other])))
    await waitFor(() => expect(pedal.buffer).toEqual(original[active]), { timeout: 2000 })
    await waitFor(() => expect(ids(pedal.buffer)).toEqual(ids(original[other])), { timeout: 2000 })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^06\\s*${nameOf(5)}`) }))
    await waitFor(() => expect(pedal.program).toBe(5))
    const n = writes(pedal.sent).length
    await act(() => new Promise((r) => setTimeout(r, 1300)))
    expect(writes(pedal.sent)).toHaveLength(n)
    expect(writes(pedal.sent).every((m) => m[4] === 0x28)).toBe(true)
    expect(pedal.memory).toEqual(original)
    expect(pedal.buffer).toEqual(original[5])
  })
})
