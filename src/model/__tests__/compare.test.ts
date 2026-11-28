import { describe, expect, it } from 'vitest'
import { CATALOG } from '../catalog'
import { savedView } from '../compare'
import { changeType, newBlock, setParam, toggleBlock, type Patch } from '../patch'

const id = (n: string) => CATALOG.find((e) => e.name === n)!.id
const device: Patch = { name: 'Dev', blocks: [newBlock(id('M Comp')), newBlock(id('Ba GEQ')), newBlock(id('SVT'))] }

describe('savedView (spec P5)', () => {
  it('nothing to compare when the working copy equals the saved one', () => {
    expect(savedView(device, device, 'patch', 0)).toBeNull()
    expect(savedView(device, device, 'block', 0)).toBeNull()
  })

  it('patch: the whole saved patch, and the working copy is not touched', () => {
    const work = setParam(toggleBlock(device, 2), 0, 0, 7)
    const before = JSON.stringify(work)
    expect(savedView(work, device, 'patch', 0)).toEqual(device)
    expect(JSON.stringify(work)).toBe(before)
  })

  it('block: only that effect goes back (parameters and ON/OFF); the rest stays as edited', () => {
    const work = setParam(setParam(toggleBlock(device, 0), 0, 0, 7), 1, 2, 20)
    const v = savedView(work, device, 'block', 0)!
    expect(v.blocks[0]).toEqual(device.blocks[0])
    expect(v.blocks[1]).toEqual(work.blocks[1])
    expect(v.blocks[1].params[2]).toBe(20)
  })

  it('block: null when that effect has no unsaved change, or is new and has no saved version', () => {
    const work = setParam(device, 0, 0, 7)
    expect(savedView(work, device, 'block', 1)).toBeNull()
    const replaced = changeType(device, 1, id('Delay'))
    expect(savedView(replaced, device, 'block', 1)).toBeNull()
    expect(savedView(replaced, device, 'patch', 1)).toEqual(device)
  })
})
