import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fakePedal } from '../../test/fakePedal'
import { toHex } from '../../transport/readOnlyGuard'
import { isAllowedReadMessage } from '../messages'
import type { LogEntry } from '../scanBank'
import { s4Approvals, s4Plan, s4T0, s4T1, s4T2, s4T3, s4T4Listen, s4T4Restore, S4_ORIG_HEX, S4_SLOT } from '../s4LiveTest'

const opts = { gapMs: 0, timeoutMs: 50, sleep: () => Promise.resolve(), now: () => 0 }
const t = { settleMs: 0, pollMs: 0, maxWaitMs: 5, editWaitMs: 0 }
const plan = s4Plan()
const ctxOf = (pedal: ReturnType<typeof fakePedal>) => ({ transport: pedal.transport, log: [] as LogEntry[], t0: 0, opts })
const writes = (sent: number[][]) => sent.filter((m) => !isAllowedReadMessage(m))
const at24 = (o: Parameters<typeof fakePedal>[0] = {}) => fakePedal({ firmware: 'os50g', current: S4_SLOT, patches: { [S4_SLOT]: plan.orig }, ...o })

describe('S4 plan matches docs/plan-escucha-en-vivo-os50g.md', () => {
  const doc = readFileSync('docs/plan-escucha-en-vivo-os50g.md', 'utf8')
  it('ORIG, C6 and the 12 Parameter Edits are the bytes in the doc', () => {
    expect(doc).toContain(`ORIG = ${S4_ORIG_HEX}`)
    expect(doc).toContain(`C6 = ${toHex(plan.c6)}`)
    plan.edits.forEach((e) => {
      expect(doc).toContain(`\`${toHex(e.up)}\` | \`${toHex(e.back)}\``)
    })
    expect(plan.edits.map((e) => `${e.effect} ${e.from}`)).toEqual(['RackComp 40', 'Ba GEQ 12', 'Ba PEQ 8', 'M Comp 40', 'ZNR 9', 'Ba Boost 35'])
  })
  it('no approval contains a Store; T2 is exactly the 12 edits', () => {
    const a = s4Approvals(plan)
    Object.values(a).forEach((x) => x.writes.forEach((w) => expect(w[4]).not.toBe(0x32)))
    expect(a.t2.writes.length).toBe(12)
  })
})

describe('S4 on the simulated 3.10 pedal', () => {
  it('T0 checks patch 24 against ORIG and remembers the active patch', async () => {
    const pedal = at24({ current: 5 })
    const r = await s4T0(ctxOf(pedal), plan, t)
    expect(r).toEqual({ active: 5, ok: true, diff: [] })
    expect(writes(pedal.sent)).toEqual([])
    // As read from the real pedal on 2026-12-12: byte 129 = 00 (another slot selected); the rest identical.
    const navigated = at24({ current: 5, patches: { [S4_SLOT]: plan.orig.map((v, i) => (i === 129 ? 0x00 : v)) } })
    expect(await s4T0(ctxOf(navigated), plan, t)).toEqual({ active: 5, ok: true, diff: [] })
    const other = fakePedal({ firmware: 'os50g', current: 5 })
    expect((await s4T0(ctxOf(other), plan, t)).ok).toBe(false)
  })

  it('full run when 0x31 works on slots 1-3 only: T1 loads C6, T2 reports per slot, T3 leaves patch 24 as ORIG', async () => {
    const pedal = at24({ paramEditSlots: 3, loadPolls: 2 })
    const ctx = ctxOf(pedal)
    expect((await s4T1(ctx, plan, { ...t, maxWaitMs: 10 })).ok).toBe(true)
    expect(pedal.buffer).toEqual(plan.c6)
    const t2 = await s4T2(ctx, plan, t)
    expect(t2.stopped).toBe(false)
    expect(t2.results.map((r) => r.up)).toEqual(['works', 'works', 'works', 'no-change', 'no-change', 'no-change'])
    expect(t2.results.every((r) => r.backOk)).toBe(true)
    const t3 = await s4T3(ctx, plan, t)
    expect(t3.loaded.ok).toBe(true)
    expect(t3.diff).toEqual([])
    expect(pedal.memory[S4_SLOT]).toEqual(plan.orig)
    expect(writes(pedal.sent).map(toHex)).toEqual([toHex(plan.c6), ...plan.edits.flatMap((e) => [toHex(e.up), toHex(e.back)]), toHex(plan.orig)])
  })

  it('T2 stops and puts ORIG back if the pedal changes something else', async () => {
    const pedal = at24({ paramEditSlots: 6 })
    const ctx = ctxOf(pedal)
    await s4T1(ctx, plan, t)
    // Simulate a pedal that also changes the name when it gets 0x31: break the buffer after the first edit.
    const send = pedal.transport.send.bind(pedal.transport)
    pedal.transport.send = (m) => {
      send(m)
      if (m[4] === 0x31 && m[5] === 1) pedal.silentEdit(plan.c6.map((v, i) => (i === 133 ? 0x41 : v)))
    }
    const r = await s4T2(ctx, plan, t)
    expect(r.stopped).toBe(true)
    expect(r.results.at(-1)!.up).toBe('other')
    expect(r.restored).toBe(true)
    expect(pedal.buffer).toEqual(plan.orig)
    expect(writes(pedal.sent).filter((m) => m[4] === 0x31).length).toBe(4) // slot 1 up/back, slot 2 up/back; nothing after
  })

  it('writes refuse to run if the pedal is not on patch 24', async () => {
    const pedal = at24()
    pedal.selectOnPedal(3)
    await expect(s4T1(ctxOf(pedal), plan, t)).rejects.toThrow(/patch 4, not 24/)
    expect(writes(pedal.sent)).toEqual([])
  })

  it('T4 records what the pedal sends while the user turns a knob, then puts ORIG back', async () => {
    const pedal = at24()
    const ctx = ctxOf(pedal)
    const listening = s4T4Listen({ ...ctx, opts: { ...opts, sleep: () => new Promise((r) => setTimeout(r, 5)) } }, 5)
    pedal.turnKnob(0, 2, 41, plan.orig.map((v, i) => (i === 20 ? v ^ 1 : v)))
    expect((await listening).messages).toEqual(['f0 52 00 5f 31 00 02 29 00 f7'])
    expect((await s4T4Restore(ctx, plan, t)).ok).toBe(true)
    expect(pedal.buffer).toEqual(plan.orig)
  })
})
