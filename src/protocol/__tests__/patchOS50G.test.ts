/*
 * Shared golden tests for the 146-byte OS50G format (ms-tests shared/README.md §8).
 * The same checks run in ms-tests (tools/test_tools.py, class SharedGolden):
 *  1. decode every case → the same `decoded` values;
 *  2. encode every 'patchfmt.encode' case on its base → the same bytes;
 *  3. rebuild the pedal cases (build 2b9, maxfx 6) from their values on a wiped
 *     base → the same bytes, except the DSP-full byte (set by the pedal);
 *  4. effects.json: every bass amp's CAB is an index into 13 cabinets, OrangeLim has no params.
 * Golden file copied by scripts/gen-effects-os50g.mjs; do not edit it here.
 */
import { describe, expect, it } from 'vitest'
import { CAB60_TO_NAME, EFFECTS_OS50G } from '../effectsOS50G.generated'
import {
  BITS_OS50G,
  byteSpans,
  CAB_BYTE_OS50G,
  decodePatchOS50G,
  encodePatchOS50G,
  FLAG_BYTE_OS50G,
  NAME_OFFSETS_OS50G,
  PatchEncodeErrorOS50G,
  slotBytes,
} from '../patchOS50G'
import bank from '../__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import golden from './os50g-patch146-golden.json'
import cabIndex from '../__fixtures__/os50g-cab-index-2026-12-06-fw3.10.json'
import { formatParam } from '../describe'
import { getEffect } from '../../model/catalog'

type Case = (typeof golden.cases)[number]
const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))
const hexId = (id: number) => `0x${id.toString(16).toUpperCase().padStart(8, '0')}`
const base = bytes(golden.cases.find((c) => 'file' in c && c.file === 'backup/post-2b9/edit.syx')!.bytes)
const DSP = golden.layout.dsp_full_byte

const asGolden = (msg: number[]) => {
  const d = decodePatchOS50G(msg)
  return {
    name: d.name,
    maxfx: d.maxFx,
    curfx: d.curFx,
    dsp_full_bits: d.dspFull,
    fx: d.effects.map((e) => ({ on: e.on, id: hexId(e.id), params: e.params, flag: e.flag, cab: e.cab })),
  }
}

describe('layout matches the shared golden file', () => {
  it('bit spans, FLAG/CAB and name bytes', () => {
    expect(BITS_OS50G).toEqual(golden.layout.bits)
    expect([...FLAG_BYTE_OS50G]).toEqual(golden.layout.flag_bytes)
    expect([...CAB_BYTE_OS50G]).toEqual(golden.layout.cab_bytes)
    expect([...NAME_OFFSETS_OS50G]).toEqual(golden.layout.name_offsets)
    expect(golden.cases.length).toBe(63)
  })
})

describe('1. decode every golden case', () => {
  it.each(golden.cases.map((c) => [('file' in c && c.file) || (c as { name: string }).name, c] as [string, Case]))('%s', (_, c) => {
    expect(asGolden(bytes(c.bytes))).toEqual(c.decoded)
  })
})

describe('2. encode every patchfmt.encode case', () => {
  const cases = golden.cases.filter((c) => c.source === 'patchfmt.encode') as (Case & { name: string; effects: { on: boolean; id: string; params: number[] }[] })[]
  it('has 40 cases', () => expect(cases.length).toBe(40))
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const fx = c.effects.map((e) => ({ on: e.on, id: parseInt(e.id, 16), params: e.params }))
    expect(Array.from(encodePatchOS50G(base, fx, c.name))).toEqual(bytes(c.bytes))
  })
})

describe('3. rebuild the pedal cases from their values', () => {
  const cases = golden.cases.filter((c) => c.source === 'pedal' && 'build' in c && c.build === '2b9' && c.decoded.maxfx === 6) as (Case & { file: string })[]
  it('has the 21 cases of build 2b9', () => expect(cases.length).toBe(21))
  it.each(cases.map((c) => [c.file, c] as const))('%s', (_, c) => {
    const want = bytes(c.bytes)
    const blank = Uint8Array.from(want)
    const wipe = (spans: readonly (readonly [number, number, number])[]) => spans.forEach(([b, m]) => (blank[b] &= ~m))
    BITS_OS50G.forEach((slot, f) => {
      slot.forEach(wipe)
      wipe(byteSpans(FLAG_BYTE_OS50G[f]))
      wipe(byteSpans(CAB_BYTE_OS50G[f]))
    })
    const fx = c.decoded.fx.map((e) => ({ on: e.on, id: parseInt(e.id, 16), params: e.params }))
    const out = encodePatchOS50G(blank, fx, c.decoded.name)
    out[DSP] = want[DSP]
    expect(Array.from(out)).toEqual(want)
  })
})

describe('effect table and encoder guards', () => {
  it('141 effects with unique ids; 26 retagged', () => {
    expect(EFFECTS_OS50G.length).toBe(141)
    expect(new Set(EFFECTS_OS50G.map((e) => e.id)).size).toBe(141)
    expect(EFFECTS_OS50G.filter((e) => e.retagged).length).toBe(26)
  })

  it('4. every bass amp has its CAB as an index into 13 cabinets; the 60B "_" amps keep 0x51 at their pedal default; OrangeLim has no params (as SharedGolden.test_effects_cab_and_params)', () => {
    const amps = EFFECTS_OS50G.filter((e) => e.encode.amp && e.origin !== '50G') // not FD Combo
    expect(amps.length).toBe(12)
    expect(EFFECTS_OS50G.filter((e) => e.cab).length).toBe(12)
    const all = new Set(Object.values(CAB60_TO_NAME))
    amps.forEach((e) => {
      const cab = e.cab!
      const keep = e.encode.cabKeep
      expect(cab.encoding).toBe('index')
      expect(cab.names.length).toBe(13)
      expect(new Set(cab.names)).toEqual(all)
      expect([e.params[7].name, e.params[7].max, e.params[7].def]).toEqual(['CAB', 12, cab.defaultIndex])
      expect(keep !== null, e.name).toBe(e.origin === '60B')
      if (keep) {
        expect(keep.byte).toBe(0x51)
        expect(cab.pedalDefault).toEqual({ p8: keep.p8, byte: keep.byte, ms60bName: CAB60_TO_NAME[keep.p8] })
        expect(CAB60_TO_NAME[keep.p8]).toBe(cab.names[cab.defaultIndex])
      } else expect(cab.pedalDefault).toBeNull()
    })
    expect(amps.filter((e) => e.encode.cabKeep).map((e) => e.name).sort()).toEqual(['Flip Top', 'G-Krueger', 'Heaven', 'Monotone', 'SMR', 'SuperB'])
    expect(EFFECTS_OS50G.filter((e) => e.params.length === 0).map((e) => e.name)).toEqual(['OrangeLim'])
  })

  it('CAB byte of a "_" amp: its byte at the pedal default, 0 for an index', () => {
    const smr = EFFECTS_OS50G.find((e) => e.name === 'SMR')!
    const keep = smr.encode.cabKeep!
    const at = (p8: number) => [0, 0, 0, 0, 0, 0, 0, p8, 0]
    expect(slotBytes(smr.id, at(keep.p8), smr.encode)[1]).toBe(0x51)
    expect(slotBytes(smr.id, at(4), smr.encode)[1]).toBe(0)
  })

  it('OrangeLim (nparams null, as 9 in patchfmt) always gets CAB byte 0', () => {
    const o = EFFECTS_OS50G.find((e) => e.name === 'OrangeLim')!
    expect(o.encode.nparams).toBeNull()
    expect(slotBytes(o.id, [0, 0, 0, 0, 0, 0, 0, 5, 0], o.encode)).toEqual([o.encode.flags * 2, 0])
  })

  it('refuses a chain length different from the base, unknown ids, guitar amps and bad names', () => {
    const thru = { on: true, id: 0, params: [] }
    expect(() => encodePatchOS50G(base, [thru])).toThrow(PatchEncodeErrorOS50G)
    const six = Array(6).fill(thru)
    const known = new Set(EFFECTS_OS50G.map((e) => e.id))
    const unknown = Array.from({ length: 64 }, (_, k) => (k << 17) | (2 << 1)).find((id) => !known.has(id))!
    expect(() => encodePatchOS50G(base, [{ on: true, id: unknown, params: [] }, ...six.slice(1)])).toThrow(/unknown effect/)
    const guitarAmp = EFFECTS_OS50G.find((e) => e.type === 4)!
    expect(() => encodePatchOS50G(base, [{ on: true, id: guitarAmp.id, params: [] }, ...six.slice(1)])).toThrow(/guitar amps/)
    expect(() => encodePatchOS50G(base, six, 'too long name')).toThrow(/name/)
  })

  it('refuses 105-byte input', () => {
    expect(() => decodePatchOS50G(base.slice(0, 104).concat([0xf7]))).toThrow(/146-byte/)
  })
})

describe('real 3.10 bank (50 patches read from the pedal)', () => {
  it('decodes every patch; every effect id is in the table', () => {
    const known = new Set([0, ...EFFECTS_OS50G.map((e) => e.id)])
    bank.patches.map(bytes).forEach((p, i) => {
      const d = decodePatchOS50G(p)
      d.effects.forEach((e, f) => expect(known.has(e.id), `patch ${i + 1} slot ${f + 1}: ${hexId(e.id)}`).toBe(true))
    })
  })
})

describe('"_" amp with a cabinet index or its 60B default, read from the pedal (ms-tests LOG 4.3a)', () => {
  const base = bytes(cabIndex.base.bytes)
  const SELECTED = [129, 130] // the slot selected on the pedal (curFx) changes; not written by the editor
  const P8: Record<string, [number, number]> = { SMR: [4, 0], GK: [6, 0], 'FLIP (60B)': [80, 0x51] }
  it.each(cabIndex.buffers.map((b) => [b.cabinet, b] as const))('Flip Top on %s: P8 and CAB byte as read; encode on the patch 43 backup gives the buffer', (_, b) => {
    const want = bytes(b.bytes)
    const d = decodePatchOS50G(want)
    const flip = EFFECTS_OS50G.find((e) => e.name === 'Flip Top')!
    expect(d.effects[1].id).toBe(flip.id)
    expect([d.effects[1].params[7], d.effects[1].cab]).toEqual(P8[b.cabinet])
    expect(formatParam(getEffect(flip.id)!.params[7], d.effects[1].params[7], 3.1)).toBe(b.cabinet)
    expect([d.effects[0].params[7], d.effects[0].cab, d.effects[2].params[7], d.effects[2].cab]).toEqual([144, 0x51, 160, 0x51])
    const out = Array.from(encodePatchOS50G(base, d.effects, d.name))
    const diff = out.flatMap((v, i) => (v === want[i] ? [] : [i]))
    expect(diff.every((i) => SELECTED.includes(i))).toBe(true)
  })
})
