import { decodePatch60B } from '../protocol/patch60b'
import { decodePatchOS50G } from '../protocol/patchOS50G'
import { PATCH_LENGTH_OS50G } from '../protocol/variant'
import type { Patch } from './patch'

/** Patch model from the bytes read from the pedal (105, or 146 on the custom MS-50G OS): the first maxFx effect slots, in order. */
export function patchFromDevice(raw: ArrayLike<number>): Patch {
  const d = raw.length === PATCH_LENGTH_OS50G ? decodePatchOS50G(raw) : decodePatch60B(raw)
  return {
    name: d.name,
    blocks: d.effects.slice(0, Math.max(1, d.maxFx)).map((e) => ({ effectId: e.id, on: e.on, params: [...e.params] })),
  }
}
