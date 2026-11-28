import { deviceBlockIndex } from './changes'
import { copyBlock, patchesEqual, type Patch } from './patch'

/** What a comparison puts back for a moment (spec §12, P5): the whole patch, or only the selected effect. */
export type CompareScope = 'patch' | 'block'

/**
 * The patch to hear and show while comparing: the working copy with the saved
 * (pedal) version put back, for the whole patch or for block `block` only
 * (its ON/OFF and parameters; the rest stays as edited). The working copy is
 * not touched. null when there is nothing to compare: no unsaved difference in
 * that scope, or the block is new and has no saved version.
 */
export function savedView(working: Patch, device: Patch, scope: CompareScope, block: number): Patch | null {
  let view: Patch
  if (scope === 'patch') view = device
  else {
    const k = deviceBlockIndex(device, working, block)
    if (k === null) return null
    view = { ...working, blocks: working.blocks.map((b, i) => (i === block ? copyBlock(device.blocks[k]) : b)) }
  }
  return patchesEqual(view, working) ? null : view
}
