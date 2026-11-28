import type { ParamDef } from '../protocol/effectTypes'

/**
 * How a numeric parameter is drawn (spec §12, P4). A presentation hint kept
 * out of the generated effect table (that file is ported data): keyed by
 * effect id, then by parameter index, like `paramInfo.ts`.
 *
 * Criterion: a fader for a linear amount that goes up and down (dB, level),
 * where a row of them reads as one curve. Not for frequencies or Q.
 * Band names and ranges checked against Zoom's "Effect Types and Parameters
 * (Ver.2)" (`docs/E_MS-60B_FX-list_v2.pdf`): 50Hz, 120Hz, 400Hz, 500Hz,
 * 800Hz, 4.5kHz, 10kHz at -12..12, then Level 0..150.
 */
export type ParamDisplay = 'knob' | 'fader'

const ALL_8 = [0, 1, 2, 3, 4, 5, 6, 7] as const

const FADERS: Readonly<Record<number, readonly number[]>> = {
  516: ALL_8, // St Bs GEQ: 7 bands + Level
  3145732: ALL_8, // Ba GEQ: 7 bands + Level
}

export function paramDisplay(effectId: number, index: number): ParamDisplay {
  return FADERS[effectId]?.includes(index) ? 'fader' : 'knob'
}

/**
 * Raw value shown as 0 for a parameter that goes below and above zero
 * (numeric display offset, e.g. raw 12 of 0..24 shown as -12..12). null when
 * the range starts at zero: the fader then fills from the bottom.
 */
export function zeroRaw(def: ParamDef): number | null {
  if (typeof def.disp !== 'number' || def.disp >= 0 || def.range.kind !== 'linear') return null
  const z = Math.round(-def.disp / (def.dispr ?? 1))
  return z > 0 && z < def.range.max ? z : null
}
