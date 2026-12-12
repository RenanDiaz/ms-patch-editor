import { describe, expect, it } from 'vitest'
import bank from '../__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import cap60 from '../__fixtures__/ms60b-bank-2026-11-10-fw2.10.json'
import { fakePedal } from '../../test/fakePedal'
import { patchFromDevice } from '../../model/fromDevice'
import { setParam } from '../../model/patch'
import { encodeForOS50G } from '../../ui/usePedalSync'
import { isAllowedReadMessage } from '../messages'
import { PedalSession, UnsupportedFirmwareError } from '../pedalSession'
import { decodePatchOS50G } from '../patchOS50G'

const fast = { gapMs: 0, timeoutMs: 50, sleep: () => Promise.resolve(), now: () => 0 }
const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))
const SLOT = 5 // patch 6 of the real capture: a chain of 6
const raw = bytes(bank.patches[SLOT])
const writes = (sent: number[][]) => sent.filter((m) => !isAllowedReadMessage(m))
const kind = (m: number[]) => (m[0] === 0xc0 ? `C0 ${m[1]}` : m[4] === 0x29 ? '29' : m[4] === 0x28 ? '28' : m[4] === 0x32 ? '32' : m.slice(0, 5).join(' '))

/** Patch 43 with block 1's first parameter changed. */
function edited() {
  const p = patchFromDevice(raw)
  const q = setParam(p, 0, 0, p.blocks[0].params[0] === 0 ? 1 : 0)
  return Array.from(encodeForOS50G(raw, q))
}

async function session(pedal: ReturnType<typeof fakePedal>) {
  const s = new PedalSession(pedal.transport, fast)
  await s.scan()
  pedal.sent.length = 0
  return s
}

describe('Save on the custom MS-50G OS (simulated pedal, real 3.10 bytes)', () => {
  it('stores only after the edit buffer matches, then reads back from memory', async () => {
    const pedal = fakePedal({ firmware: 'os50g', loadPolls: 2 })
    const s = await session(pedal)
    const want = edited()
    const r = await s.saveOS50G(SLOT, want, raw)
    expect(r).toMatchObject({ stored: true, diff: [], waitedMs: 1500 })
    expect(r.ack).toEqual([0xf0, 0x52, 0x00, 0x5f, 0x00, 0x00, 0xf7])
    expect(pedal.memory[SLOT]).toEqual(want)
    expect(pedal.sent.map(kind)).toEqual(['C0 5', '28', '29', '29', '29', '32', 'C0 6', 'C0 5', '29'])
    expect(writes(pedal.sent)).toEqual([want, [0xf0, 0x52, 0x00, 0x5f, 0x32, 0x01, 0x00, 0x00, SLOT, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf7]])
    expect(s.activeProgram).toBe(SLOT)
  })

  it('if the pedal changes what it got: no Store, the original goes back to the edit buffer', async () => {
    const want = edited()
    const same = (b: number[]) => b.length === want.length && b.every((v, i) => v === want[i])
    // The pedal corrects the CAB byte of slot 1 in what it gets (as in ms-tests LOG 3.2e); the original goes in unchanged.
    const pedal = fakePedal({ firmware: 'os50g', rewrite: (b) => (same(b) ? b.map((v, i) => (i === 23 ? 1 : v)) : b) })
    const s = await session(pedal)
    const before = pedal.memory[SLOT].slice()
    const r = await s.saveOS50G(SLOT, want, raw, { maxWaitMs: 2000 })
    expect(r.stored).toBe(false)
    expect(r.diff).toEqual([23])
    expect(r.restored).toBe(true)
    expect(pedal.sent.some((m) => m[4] === 0x32)).toBe(false)
    expect(writes(pedal.sent)).toEqual([want, raw])
    expect(pedal.buffer).toEqual(raw)
    expect(pedal.memory[SLOT]).toEqual(before)
  })

  it('refuses the wrong length or the wrong firmware, sending nothing', async () => {
    const os = fakePedal({ firmware: 'os50g' })
    const s = await session(os)
    await expect(s.save(SLOT, bytes(cap60.patches[0]))).rejects.toThrow(UnsupportedFirmwareError)
    await expect(s.save(SLOT, raw)).rejects.toThrow(UnsupportedFirmwareError)
    expect(os.sent).toEqual([])

    const f = fakePedal()
    const s60 = await session(f)
    await expect(s60.saveOS50G(SLOT, raw, raw)).rejects.toThrow(UnsupportedFirmwareError)
    await expect(s60.save(SLOT, raw)).rejects.toThrow(UnsupportedFirmwareError)
    expect(f.sent).toEqual([])
  })
})

describe('encodeForOS50G (editor → 146 bytes)', () => {
  it('keeps the chain length of the pedal, filling with THRU', () => {
    const p = patchFromDevice(raw)
    const shorter = { ...p, blocks: p.blocks.slice(0, 2) }
    const d = decodePatchOS50G(encodeForOS50G(raw, shorter))
    expect(d.maxFx).toBe(6)
    expect(d.effects.slice(2).every((e) => e.id === 0 && e.on)).toBe(true)
    expect(d.effects.slice(0, 2).map((e) => e.id)).toEqual(p.blocks.slice(0, 2).map((b) => b.effectId))
  })

  it('unchanged patch → the same bytes (apart from DSP-full bits, which the pedal sets)', () => {
    const out = encodeForOS50G(raw, patchFromDevice(raw))
    expect(Array.from(out)).toEqual(raw)
  })

  it('the 8 real patches with a chain of 6, unchanged, encode to the bytes read (FLAG/CAB rule holds on them)', () => {
    const six = bank.patches.map(bytes).filter((b) => decodePatchOS50G(b).maxFx === 6)
    expect(six.length).toBe(8)
    six.forEach((b) => expect(Array.from(encodeForOS50G(b, patchFromDevice(b)))).toEqual(b))
  })

  it('refuses patches whose chain on the pedal is not 6 (untested on the custom OS)', () => {
    const one = bank.patches.map(bytes).find((b) => decodePatchOS50G(b).maxFx === 1)!
    expect(() => encodeForOS50G(one, patchFromDevice(one))).toThrow(/chain of 1 slot\./)
  })
})

