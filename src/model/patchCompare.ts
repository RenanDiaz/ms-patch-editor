import { getEffect, THRU_ID } from './catalog'
import { effectName } from './changes'
import type { Block, Patch } from './patch'

/**
 * Two different patches side by side (Nancho Bass report, section 4: "33 against 34,
 * to see that only the drive changes"). Read only: nothing here is sent to the pedal.
 *
 * Blocks are matched by position, the order the signal goes through them. When both
 * positions hold the same effect, its ON/OFF and each parameter are compared; when the
 * effects differ, the position counts as one difference and each side lists its own values.
 */
export interface ParamRow {
  index: number
  name: string
  a: number
  b: number
  differs: boolean
}

export interface BlockRow {
  /** Position in the chain, from 0. */
  position: number
  /** null: that patch has no block (or an empty THRU block) at this position. */
  a: Block | null
  b: Block | null
  /** Both sides hold the same effect: `params` compares them one by one. */
  sameEffect: boolean
  bypassDiffers: boolean
  /** Only when `sameEffect`. */
  params: ParamRow[]
  /** Differences at this position: 1 for a different effect, otherwise ON/OFF plus each parameter. */
  differences: number
}

export interface PatchComparison {
  nameDiffers: boolean
  blocks: BlockRow[]
  differences: number
}

const present = (b: Block | undefined): Block | null => (b && b.effectId !== THRU_ID ? b : null)

export function comparePatches(a: Patch, b: Patch): PatchComparison {
  const n = Math.max(a.blocks.length, b.blocks.length)
  const blocks: BlockRow[] = []
  for (let i = 0; i < n; i++) {
    const x = present(a.blocks[i])
    const y = present(b.blocks[i])
    if (!x && !y) continue
    const sameEffect = !!x && !!y && x.effectId === y.effectId
    const bypassDiffers = sameEffect && x.on !== y.on
    const params: ParamRow[] = sameEffect
      ? (getEffect(x.effectId)?.params ?? []).map((def, j) => ({
          index: j,
          name: def.name,
          a: x.params[j],
          b: y!.params[j],
          differs: x.params[j] !== y!.params[j],
        }))
      : []
    const differences = sameEffect ? Number(bypassDiffers) + params.filter((p) => p.differs).length : 1
    blocks.push({ position: i, a: x, b: y, sameEffect, bypassDiffers, params, differences })
  }
  const nameDiffers = a.name !== b.name
  return { nameDiffers, blocks, differences: blocks.reduce((s, r) => s + r.differences, 0) }
}

/** One line saying where the patches differ, e.g. "2 differences, all in block 2 · Ba Squeak". The name is not counted. */
export function comparisonSummary(c: PatchComparison): string {
  const where = c.blocks.filter((r) => r.differences > 0)
  if (where.length === 0) return 'Same effects and settings.'
  const n = c.differences
  const count = `${n} ${n === 1 ? 'difference' : 'differences'}`
  if (where.length === 1) {
    const r = where[0]
    const blk = r.sameEffect ? effectName(r.a!.effectId) : 'different effects'
    return `${count}, ${n === 1 ? '' : 'all '}in block ${r.position + 1} · ${blk}.`
  }
  return `${count}, in blocks ${where.map((r) => r.position + 1).join(', ')}.`
}
