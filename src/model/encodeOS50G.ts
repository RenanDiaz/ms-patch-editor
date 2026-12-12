import { decodePatchOS50G, encodePatchOS50G } from '../protocol/patchOS50G'
import type { Patch } from './patch'

/**
 * 146-byte patch for the custom MS-50G OS, encoded over the bytes read from the
 * slot. Only patches whose chain on the pedal is 6 long: the case validated by
 * ms-tests (all its writes use 6, padded with THRU), and the 8 real patches with a
 * chain of 6 re-encode byte for byte. Shorter chains keep old data in the slots
 * after the chain, which the encoder would overwrite with THRU; writing them, or
 * changing the chain length, is not tested on the pedal.
 */
export function encodeForOS50G(raw: ArrayLike<number>, working: Patch): Uint8Array {
  const n = decodePatchOS50G(raw).maxFx
  if (n !== OS50G_CHAIN) throw new Error(chainLengthText(n))
  const effects = Array.from({ length: n }, (_, i) => {
    const b = working.blocks[i]
    return b ? { on: b.on, id: b.effectId, params: b.params } : { on: true, id: 0, params: [] }
  })
  return encodePatchOS50G(raw, effects, working.name)
}

/** Chain length the editor writes on the custom MS-50G OS. */
export const OS50G_CHAIN = 6

export const chainLengthText = (n: number) =>
  `On the pedal this patch has a chain of ${n} slot${n === 1 ? '' : 's'}. The editor saves only patches with a chain of ${OS50G_CHAIN} on the custom MS-50G OS for now (other lengths are not tested). Use a patch with ${OS50G_CHAIN} slots.`

export const liveChainText = (n: number) =>
  `Live: on the pedal this patch has a chain of ${n} slot${n === 1 ? '' : 's'}. On the custom MS-50G OS the editor plays only patches with a chain of ${OS50G_CHAIN} (other lengths are not tested). Nothing was sent.`
