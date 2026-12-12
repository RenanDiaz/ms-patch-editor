import { encodePatch60B } from '../protocol/patch60b'
import { PATCH_LENGTH_OS50G } from '../protocol/variant'
import { decodePatchOS50G } from '../protocol/patchOS50G'
import { encodeForOS50G, liveChainText, OS50G_CHAIN } from './encodeOS50G'
import { parameterEdit } from '../protocol/writeMessages'
import { patchesEqual, type Patch } from './patch'

/**
 * Effects whose parameters can be sent with 0x31: the first 3 slots, on fw 2.10
 * (docs/protocol.md §9.3) and on the custom MS-50G OS 3.10 (docs/plan-escucha-en-vivo-os50g.md, S4).
 */
export const PARAM_EDIT_EFFECTS = 3

/** The patch as the pedal will encode it (for 0x28). */
export const toEncodable = (p: Patch) => ({
  name: p.name,
  effects: p.blocks.map((b) => ({ on: b.on, id: b.effectId, params: b.params })),
})

/**
 * Messages that take the pedal's edit buffer from `from` to `to` (live listening):
 * - only parameter values of effects 1-3 changed → one 0x31 per changed value;
 * - anything else (effects 4-6, on/off, type, order, count, name) → one 0x28 with
 *   the whole patch, encoded over `raw` (the bytes read from the slot: 105, or
 *   146 on the custom MS-50G OS).
 */
export function liveMessages(from: Patch, to: Patch, raw: ArrayLike<number>): Uint8Array[] {
  if (patchesEqual(from, to)) return []
  if (raw.length === PATCH_LENGTH_OS50G) {
    const n = decodePatchOS50G(raw).maxFx
    if (n !== OS50G_CHAIN) throw new Error(liveChainText(n))
  }
  const sameShape =
    from.name === to.name &&
    from.blocks.length === to.blocks.length &&
    from.blocks.every((b, i) => b.effectId === to.blocks[i].effectId && b.on === to.blocks[i].on)
  if (sameShape) {
    const edits: Uint8Array[] = []
    let onlyFirstThree = true
    to.blocks.forEach((b, i) =>
      b.params.forEach((v, j) => {
        if (v === from.blocks[i].params[j]) return
        if (i >= PARAM_EDIT_EFFECTS) onlyFirstThree = false
        else edits.push(parameterEdit(i, j + 2, v))
      }),
    )
    if (onlyFirstThree) return edits
  }
  return [raw.length === PATCH_LENGTH_OS50G ? encodeForOS50G(raw, to) : encodePatch60B(raw, toEncodable(to))]
}
