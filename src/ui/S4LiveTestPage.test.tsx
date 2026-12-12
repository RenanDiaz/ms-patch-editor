import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { isAllowedReadMessage } from '../protocol/messages'
import { s4Plan, S4_SLOT } from '../protocol/s4LiveTest'
import { fakePedal } from '../test/fakePedal'
import { S4LiveTestPage } from './S4LiveTestPage'

const plan = s4Plan()
const fast = { gapMs: 0, timeoutMs: 50, sleep: () => Promise.resolve(), now: () => 0 }
const writes = (sent: number[][]) => sent.filter((m) => !isAllowedReadMessage(m))

function open(pedal: ReturnType<typeof fakePedal>) {
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
  render(<S4LiveTestPage sessionOptions={fast} connect={async () => ({ transport: pedal.transport, inputName: 'ZOOM', outputName: 'ZOOM' })} />)
}
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('S4LiveTestPage (simulated pedal)', () => {
  it('refuses when patch 24 is not the one in the plan, sending nothing', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    open(pedal)
    click(/1. Connect/)
    await screen.findByText(/Connected/)
    click(/2. Back up/)
    expect(await screen.findByText(/Patch 24 is not the one in the plan/)).toBeTruthy()
    expect(writes(pedal.sent)).toEqual([])
  })

  it('refuses the factory firmware', async () => {
    const pedal = fakePedal()
    open(pedal)
    click(/1. Connect/)
    await screen.findByText(/Connected/)
    click(/2. Back up/)
    expect(await screen.findByText(/custom MS-50G OS/)).toBeTruthy()
    expect(writes(pedal.sent)).toEqual([])
  })

  it('needs the backup downloaded and T0 before T1; T1 asks with the exact bytes and sends only C6', async () => {
    const pedal = fakePedal({ firmware: 'os50g', patches: { [S4_SLOT]: plan.orig } })
    open(pedal)
    click(/1. Connect/)
    await screen.findByText(/Connected/)
    click(/2. Back up/)
    await screen.findByText(/patch 24 matches the plan/)
    expect((screen.getByRole('button', { name: /T0/ }) as HTMLButtonElement).disabled).toBe(true)
    click(/3. Download backup/)
    click(/T0/)
    await screen.findByText(/Patch 24 = ORIG/, {}, { timeout: 3000 })
    click(/T1/)
    expect(await screen.findByText(/No Store/)).toBeTruthy()
    expect(writes(pedal.sent)).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send', hidden: true }))
    await screen.findByText(/C6 loaded/, {}, { timeout: 3000 })
    expect(writes(pedal.sent)).toEqual([plan.c6])
    await waitFor(() => expect((screen.getByRole('button', { name: /T2/ }) as HTMLButtonElement).disabled).toBe(false))
  })
})
