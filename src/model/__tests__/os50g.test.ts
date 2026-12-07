import { describe, expect, it } from 'vitest'
import bank from '../../protocol/__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import { EFFECTS_60B } from '../../protocol/effects60b.generated'
import { EFFECTS_OS50G } from '../../protocol/effectsOS50G.generated'
import { formatParam } from '../../protocol/describe'
import { CATALOG, CATALOG_OS50G, effectsForFirmware, getEffect, maxBlocksFor, ms60bIdOf } from '../catalog'
import { effectInfo } from '../effectInfo'
import { patchFromDevice } from '../fromDevice'
import { addBlock, canSave, newBlock, pasteInsert } from '../patch'
import { paramInfo } from '../paramInfo'
import { paramScale } from '../../ui/paramControl'

const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))

describe('catalog of the custom MS-50G OS firmware', () => {
  it('has the 140 effects with an MS-60B equivalent (FD Combo left out), in the pedal browser order', () => {
    expect(CATALOG_OS50G.length).toBe(140)
    expect(effectsForFirmware(3.1)).toEqual(CATALOG_OS50G)
    expect(effectsForFirmware(2.1).length).toBe(CATALOG.length - 1)
    const cats = CATALOG_OS50G.map((e) => e.category)
    expect(cats.indexOf('OD/DIST')).toBeGreaterThan(cats.lastIndexOf('DYN/FLTR'))
  })

  it('retagged ids do not clash with MS-60B ids; shared ids have identical parameters', () => {
    const ids60 = new Map(EFFECTS_60B.map((e) => [e.id, e]))
    EFFECTS_OS50G.filter((e) => e.retagged).forEach((e) => expect(ids60.has(e.id)).toBe(false))
    CATALOG_OS50G.filter((e) => ids60.has(e.id)).forEach((e) => expect(e.params).toEqual(ids60.get(e.id)!.params))
  })

  it('bass amps are in OD/DIST with their new id and keep the MS-60B help texts', () => {
    const svt = CATALOG_OS50G.find((e) => e.name === 'SVT')!
    expect(svt.category).toBe('OD/DIST')
    expect(getEffect(svt.id)?.name).toBe('SVT')
    expect(ms60bIdOf(svt.id)).toBe(0x0020000a)
    expect(effectInfo(svt.id)).toEqual(effectInfo(0x0020000a))
    expect(paramInfo(svt.id, 0)).toEqual(paramInfo(0x0020000a, 0))
  })

  it('B1Xon amps: CAB is an index 0..12 shown with the amp own names (Acoustic has its own order)', () => {
    const svt = CATALOG_OS50G.find((e) => e.name === 'SVT')!
    const ac = CATALOG_OS50G.find((e) => e.name === 'acoustic')!
    expect(svt.params[7].range).toEqual({ kind: 'linear', max: 12 })
    expect(formatParam(svt.params[7], 1, 3.1)).toBe('Sp B')
    expect(formatParam(ac.params[7], 1, 3.1)).toBe('B-Man')
  })

  it('60B "_" amps: CAB is an index too, plus the pedal default (value 64 for SMR), offered last and used as default', () => {
    const smr = CATALOG_OS50G.find((e) => e.name === 'SMR')!
    const cab = smr.params[7]
    expect(cab.range).toEqual({ kind: 'linear', max: 12 })
    expect(cab.def).toBe(64)
    expect(formatParam(cab, 64, 3.1)).toBe('SMR (pedal default)')
    expect(formatParam(cab, 4, 3.1)).toBe((cab.disp as string[])[4])
    const scale = paramScale(cab, 3.1)
    expect(scale.steps).toBe(14)
    expect(scale.toRaw(13)).toBe(64)
    expect(scale.toPos(64)).toBe(13)
    expect(scale.toPos(6)).toBe(6)
    expect(newBlock(smr.id).params[7]).toBe(64)
  })
})

describe('6 blocks on the custom firmware', () => {
  it('maxBlocksFor', () => {
    expect(maxBlocksFor(2.1)).toBe(4)
    expect(maxBlocksFor(3.1)).toBe(6)
  })

  it('add, paste and save checks use the given maximum', () => {
    let p = { name: 'X', blocks: [newBlock(0x00200002)] }
    for (let i = 0; i < 7; i++) p = addBlock(p, 0x00200002, undefined, 6)
    expect(p.blocks.length).toBe(6)
    expect(addBlock(p, 0x00200002).blocks.length).toBe(6)
    expect(pasteInsert(p, 0, newBlock(0x00200002), 6).blocks.length).toBe(6)
    expect(canSave(p, 6).reason ?? '').not.toMatch(/blocks/)
    expect(canSave(p).reason).toMatch(/1 to 4 blocks/)
  })

  it('patchFromDevice reads the 50 real 146-byte patches; their effects are all known', () => {
    bank.patches.map(bytes).forEach((raw) => {
      const p = patchFromDevice(raw)
      expect(p.blocks.length).toBeGreaterThan(0)
      expect(p.blocks.length).toBeLessThanOrEqual(6)
      p.blocks.forEach((b) => expect(b.effectId === 0 || !!getEffect(b.effectId)).toBe(true))
    })
  })
})
