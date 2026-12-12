import { describe, expect, it } from 'vitest'
import { CATALOG, THRU_ID } from '../catalog'
import { comparePatches, comparisonSummary } from '../patchCompare'
import { newBlock, setParam, toggleBlock, type Patch } from '../patch'

const id = (n: string) => CATALOG.find((e) => e.name === n)!.id
/** An A/B pair like the Nancho Bass report's 33 and 34: same chain, the drive differs. */
const a: Patch = { name: 'NanchoBass', blocks: [newBlock(id('M Comp')), toggleBlock({ name: '', blocks: [newBlock(id('Ba Squeak'))] }, 0).blocks[0], newBlock(id('SVT')), newBlock(id('Ba GEQ'))] }

describe('comparePatches (two different patches, read only)', () => {
  it('a patch against itself: no differences', () => {
    const c = comparePatches(a, a)
    expect(c.differences).toBe(0)
    expect(c.nameDiffers).toBe(false)
    expect(c.blocks.map((r) => r.sameEffect)).toEqual([true, true, true, true])
    expect(comparisonSummary(c)).toBe('Same effects and settings.')
  })

  it('A against B: only the drive differs (ON/OFF and two parameters)', () => {
    const b = { ...setParam(setParam(toggleBlock(a, 1), 1, 0, 20), 1, 1, 35), name: 'NanchoGrit' }
    const c = comparePatches(a, b)
    expect(c.nameDiffers).toBe(true)
    expect(c.differences).toBe(3)
    expect(c.blocks.map((r) => r.differences)).toEqual([0, 3, 0, 0])
    const drive = c.blocks[1]
    expect(drive.bypassDiffers).toBe(true)
    expect(drive.params.filter((p) => p.differs).map((p) => [p.index, p.b])).toEqual([
      [0, 20],
      [1, 35],
    ])
    expect(comparisonSummary(c)).toBe('3 differences, all in block 2 · Ba Squeak.')
  })

  it('a different effect at a position counts once and compares no parameters', () => {
    const b: Patch = { ...a, blocks: [newBlock(id('OptComp')), ...a.blocks.slice(1)] }
    const c = comparePatches(a, b)
    expect(c.blocks[0]).toMatchObject({ sameEffect: false, differences: 1, params: [] })
    expect(comparisonSummary(c)).toBe('1 difference, in block 1 · different effects.')
  })

  it('positions past the shorter chain, or empty (THRU) on both sides, are handled', () => {
    const short: Patch = { name: 'S', blocks: [a.blocks[0], newBlock(THRU_ID)] }
    const c = comparePatches(short, a)
    expect(c.blocks.map((r) => [r.position, !!r.a, !!r.b])).toEqual([
      [0, true, true],
      [1, false, true],
      [2, false, true],
      [3, false, true],
    ])
    expect(comparisonSummary(c)).toBe('3 differences, in blocks 2, 3, 4.')
    const thru: Patch = { name: 'T', blocks: [newBlock(THRU_ID), newBlock(THRU_ID)] }
    expect(comparePatches(thru, thru).blocks).toEqual([])
  })
})
