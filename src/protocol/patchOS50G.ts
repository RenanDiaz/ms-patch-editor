/*
 * 146-byte patch format of the custom MS-50G OS on the MS-60B (firmware 3.10,
 * 6 effects per patch): decoder and encoder.
 *
 * Bit spans ported from js/apatch.js of g200kg/zoom-ms-utility
 * (commit 5bf930c8e1622b0c70c0c3d761424f84955a227a): `bits` for 6 effects,
 * `GetBits`, `SetBits`, `ReadBin`, `GetMaxFxBit`, `GetCurFxBit`.
 *
 * MIT License
 * Copyright (c) 2017 — zoom-ms-utility by g200kg (original LICENSE names no holder)
 * See THIRD_PARTY_NOTICES.md for the full license text.
 *
 * Differences from g200kg, measured on the user's pedal by ms-tests
 * (shared/README.md §3, LOG.md 3.0, 3.2c, 3.2e), and mirrored from its
 * reference implementation tools/patchfmt.py:
 *  - slot 5, param 9: the high bit is (101, 0x04, 5), not (106, 0x04, 5);
 *  - two 8-bit bytes per slot outside g200kg's spans: FLAG (= the ZDL's
 *    bass_flags × 2; if wrong the pedal leaves the effect as THRU) and CAB
 *    (rule in slotBytes below; if wrong the pedal corrects it). g200kg's
 *    AMP cabinet rule (0x50/0x51 by value) does not apply on this OS (LOG 4.3);
 *  - encoding always starts from 146 bytes read from the pedal and rewrites
 *    every slot, the name and FLAG/CAB; it never builds a patch from a template.
 * Test vectors: src/protocol/__tests__/os50g-patch146-golden.json (shared with ms-tests).
 */
import { EFFECTS_OS50G } from './effectsOS50G.generated'
import { isPatchDataOS50G, PATCH_LENGTH_OS50G } from './variant'

export const EFFECT_SLOTS_OS50G = 6

export interface EffectDefOS50G {
  id: number
  name: string
  /** Category of the pedal's effect browser: DYN/FLTR, OD/DIST, AMP, MOD/SFX, DLY/REV. */
  category: string
  /** Order inside the category (flst.index). */
  order: number
  /** Effect type (bits 1-5 of the id). */
  type: number
  origin: string
  /** The id is not the one it had on the factory MS-60B firmware. */
  retagged: boolean
  ms60bId: number | null
  encode: { flags: number; amp: boolean; cabKeep: { p8: number; byte: number } | null; nparams: number | null }
  dsp: number
  /** max null: a g200kg macro the table leaves unresolved (only FD Combo, a guitar amp the encoder refuses). */
  params: { name: string; max: number | null; def: number; values?: number[] }[]
  /**
   * Cabinet parameter (param 8) of the 12 bass amps: an index 0..12 into `names`
   * (Acoustic has its own order). `pedalDefault`: the 6 "_" amps of the 60B load with a
   * 60B-style value (> 12) and CAB byte 0x51, which the pedal keeps (ms-tests LOG 4.3)
   * and shows as the 60B cabinet `ms60bName` (LOG 4.3a).
   */
  cab: {
    encoding: 'index'
    names: string[]
    defaultIndex: number
    pedalDefault: { p8: number; byte: number; ms60bName: string } | null
  } | null
}

/** [byte offset, mask, shift]; shift >= 0 → left, < 0 → right. */
type BitSpan = readonly [number, number, number]

/** BITS[slot][value]: value 0 on/off, 1 effect id, 2..10 params 1..9 (js/apatch.js:42-123, one fix, see header). */
export const BITS_OS50G: readonly (readonly (readonly BitSpan[])[])[] = [
  [
    [[6, 1, 0]],
    [[5, 0x40, 24], [6, 0x7e, 16], [7, 0x07, 8], [9, 0x1f, 0]],
    [[9, 0x60, -5], [5, 0x8, -1], [10, 0x7f, 3], [5, 0x4, 8], [11, 0x1, 11]],
    [[11, 0x7c, -2], [5, 0x2, 4], [12, 0x1f, 6]],
    [[5, 0x1, 0], [14, 0x7f, 1], [13, 0x40, 2], [15, 0x3, 9]],
    [[15, 0x70, -4], [13, 0x20, -2], [16, 0x0f, 4]],
    [[16, 0x70, -4], [13, 0x10, -1], [17, 0x0f, 4]],
    [[17, 0x70, -4], [13, 0x08, 0], [18, 0x0f, 4]],
    [[18, 0x70, -4], [13, 0x04, 1], [19, 0x0f, 4]],
    [[19, 0x70, -4], [13, 0x02, 2], [20, 0x1f, 4]],
    [[24, 0x7f, 0], [21, 0x10, 3]],
  ],
  [
    [[26, 1, 0]],
    [[21, 0x4, 28], [26, 0x7e, 16], [27, 0x07, 8], [30, 0x1f, 0]],
    [[30, 0x60, -5], [29, 0x40, -4], [31, 0x7f, 3], [29, 0x20, 5], [32, 0x1, 11]],
    [[32, 0x7c, -2], [29, 0x10, 1], [33, 0x1f, 6]],
    [[29, 0x8, -3], [34, 0x7f, 1], [29, 0x4, 6], [35, 0x3, 9]],
    [[35, 0x70, -4], [29, 0x2, 2], [36, 0x0f, 4]],
    [[36, 0x70, -4], [29, 0x1, 3], [38, 0x0f, 4]],
    [[38, 0x70, -4], [37, 0x40, -3], [39, 0x0f, 4]],
    [[39, 0x70, -4], [37, 0x20, -2], [40, 0x0f, 4]],
    [[40, 0x70, -4], [37, 0x10, -1], [41, 0x1f, 4]],
    [[44, 0x7f, 0], [37, 0x1, 7]],
  ],
  [
    [[47, 1, 0]],
    [[45, 0x20, 25], [47, 0x7e, 16], [48, 0x07, 8], [50, 0x1f, 0]],
    [[50, 0x60, -5], [45, 0x4, 0], [51, 0x7f, 3], [45, 0x2, 9], [52, 0x1, 11]],
    [[52, 0x7c, -2], [45, 0x1, 5], [54, 0x1f, 6]],
    [[53, 0x40, -6], [55, 0x7f, 1], [53, 0x20, 3], [56, 0x3, 9]],
    [[56, 0x70, -4], [53, 0x10, -1], [57, 0x0f, 4]],
    [[57, 0x70, -4], [53, 0x8, 0], [58, 0x0f, 4]],
    [[58, 0x70, -4], [53, 0x4, 1], [59, 0x0f, 4]],
    [[59, 0x70, -4], [53, 0x2, 2], [60, 0x0f, 4]],
    [[60, 0x70, -4], [53, 0x1, 3], [62, 0x1f, 4]],
    [[65, 0x7f, 0], [61, 0x8, 4]],
  ],
  [
    [[67, 1, 0]],
    [[61, 0x2, 29], [67, 0x7e, 16], [68, 0x07, 8], [71, 0x1f, 0]],
    [[71, 0x60, -5], [69, 0x20, -3], [72, 0x7f, 3], [69, 0x10, 6], [73, 0x1, 11]],
    [[73, 0x7c, -2], [69, 0x8, 2], [74, 0x1f, 6]],
    [[69, 0x4, -2], [75, 0x7f, 1], [69, 0x2, 7], [76, 0x3, 9]],
    [[76, 0x70, -4], [69, 0x1, 3], [78, 0x0f, 4]],
    [[78, 0x70, -4], [77, 0x40, -3], [79, 0x0f, 4]],
    [[79, 0x70, -4], [77, 0x20, -2], [80, 0x0f, 4]],
    [[80, 0x70, -4], [77, 0x10, -1], [81, 0x0f, 4]],
    [[81, 0x70, -4], [77, 0x8, 0], [82, 0x1f, 4]],
    [[86, 0x7f, 0], [85, 0x40, 1]],
  ],
  [
    [[88, 1, 0]],
    [[85, 0x10, 26], [88, 0x7e, 16], [89, 0x07, 8], [91, 0x1f, 0]],
    [[91, 0x60, -5], [85, 0x2, 1], [92, 0x7f, 3], [85, 0x1, 10], [94, 0x1, 11]],
    [[94, 0x7c, -2], [93, 0x40, -1], [95, 0x1f, 6]],
    [[93, 0x20, -5], [96, 0x7f, 1], [93, 0x10, 4], [97, 0x3, 9]],
    [[97, 0x70, -4], [93, 0x8, 0], [98, 0x0f, 4]],
    [[98, 0x70, -4], [93, 0x4, 1], [99, 0x0f, 4]],
    [[99, 0x70, -4], [93, 0x2, 2], [100, 0x0f, 4]],
    [[100, 0x70, -4], [93, 0x1, 3], [102, 0x0f, 4]],
    [[102, 0x70, -4], [101, 0x40, -3], [103, 0x1f, 4]],
    [[106, 0x7f, 0], [101, 0x4, 5]], // g200kg: (106, 0x4, 5). Byte 106's high bit lives in 101 (LOG 3.0).
  ],
  [
    [[108, 1, 0]],
    [[101, 0x1, 30], [108, 0x7e, 16], [110, 0x07, 8], [112, 0x1f, 0]],
    [[112, 0x60, -5], [109, 0x10, -2], [113, 0x7f, 3], [109, 0x8, 7], [114, 0x1, 11]],
    [[114, 0x7c, -2], [109, 0x4, 3], [115, 0x1f, 6]],
    [[109, 0x2, -1], [116, 0x7f, 1], [109, 0x1, 8], [118, 0x3, 9]],
    [[118, 0x70, -4], [117, 0x40, -3], [119, 0x0f, 4]],
    [[119, 0x70, -4], [117, 0x20, -2], [120, 0x0f, 4]],
    [[120, 0x70, -4], [117, 0x10, -1], [121, 0x0f, 4]],
    [[121, 0x70, -4], [117, 0x8, 0], [122, 0x0f, 4]],
    [[122, 0x70, -4], [117, 0x4, 1], [123, 0x1f, 4]],
    [[127, 0x7f, 0], [125, 0x20, 2]],
  ],
]

/** The 10 name bytes (from 132, skipping the 7-bit packing's high-bit bytes 133 and 141). */
export const NAME_OFFSETS_OS50G = [132, 134, 135, 136, 137, 138, 139, 140, 142, 143] as const
const NAME_START = 132
const NAME_SCAN_LENGTH = 13
const MAX_FX_OFFSET = 130
const DSP_OFFSET = 129
/** Per-slot 8-bit bytes outside BITS (shared/README.md §3). */
export const FLAG_BYTE_OS50G = [8, 28, 49, 70, 90, 111] as const
export const CAB_BYTE_OS50G = [23, 43, 64, 84, 105, 126] as const
const GUITAR_AMP_TYPE = 4

export interface DecodedEffectOS50G {
  on: boolean
  id: number
  /** Raw values of params 1..9. */
  params: number[]
  /** FLAG byte as stored (bass_flags × 2). */
  flag: number
  /** CAB byte as stored. */
  cab: number
}

export interface DecodedPatchOS50G {
  name: string
  effects: DecodedEffectOS50G[]
  /** Length of the chain (1..6), bits 2-4 of byte 130. */
  maxFx: number
  /** g200kg's "current effect" reading: 6 − (130&1, 125&8, 129&0x40). Meaning not verified (README §3). */
  curFx: number
  /** Bit n = the pedal marked slot n+1 as DSP full (byte 129 & 0x3F). Set by the pedal only. */
  dspFull: number
  raw: Uint8Array
}

export class PatchFormatErrorOS50G extends Error {}
export class PatchEncodeErrorOS50G extends Error {}

function getBits(dat: ArrayLike<number>, spans: readonly BitSpan[]): number {
  let val = 0
  for (const [offset, mask, shift] of spans) {
    const v = dat[offset] & mask
    val |= shift >= 0 ? v << shift : v >> -shift
  }
  return val >>> 0
}

function setBits(dat: Uint8Array, spans: readonly BitSpan[], val: number): void {
  for (const [offset, mask, shift] of spans) {
    const v = shift >= 0 ? val >>> shift : val << -shift
    dat[offset] = (dat[offset] & ~mask & 0x7f) | (v & mask)
  }
}

/** Spans of a whole 8-bit value at packed position `pos`: 7 low bits there, the high bit in its group's high-bit byte. */
export function byteSpans(pos: number): readonly BitSpan[] {
  const hb = 5 + 8 * Math.floor((pos - 5) / 8)
  const bit = 0x40 >> (pos - hb - 1)
  return [
    [pos, 0x7f, 0],
    [hb, bit, 8 - (32 - Math.clz32(bit))],
  ]
}

export function decodePatchOS50G(msg: ArrayLike<number>): DecodedPatchOS50G {
  if (!isPatchDataOS50G(msg)) throw new PatchFormatErrorOS50G(`not a 146-byte OS50G patch message (length ${msg.length})`)
  // As ReadBin: 13 bytes from the name start, zero bytes skipped, trailing spaces trimmed.
  let name = ''
  for (let j = 0; j < NAME_SCAN_LENGTH; j++) {
    const c = msg[NAME_START + j]
    if (c) name += String.fromCharCode(c)
  }
  name = name.replace(/ +$/, '')
  const effects = BITS_OS50G.map((fx, f) => {
    const v = fx.map((spans) => getBits(msg, spans))
    return {
      on: v[0] === 1,
      id: v[1],
      params: v.slice(2),
      flag: getBits(msg, byteSpans(FLAG_BYTE_OS50G[f])),
      cab: getBits(msg, byteSpans(CAB_BYTE_OS50G[f])),
    }
  })
  return {
    name,
    effects,
    maxFx: (msg[MAX_FX_OFFSET] & 0x1c) >> 2,
    curFx: 6 - (((msg[130] & 1) << 2) + ((msg[125] & 8) >> 2) + ((msg[129] & 0x40) >> 6)),
    dspFull: msg[DSP_OFFSET] & 0x3f,
    raw: Uint8Array.from(msg as ArrayLike<number>),
  }
}

const BY_ID = new Map(EFFECTS_OS50G.map((e) => [e.id, e]))
export const findEffectOS50G = (id: number): EffectDefOS50G | undefined => BY_ID.get(id)

export interface EncodableEffectOS50G {
  on: boolean
  id: number
  /** Params 1..9; missing entries are 0. */
  params: readonly number[]
}

/** Encoder inputs of one effect: from EFFECTS_OS50G (or given, e.g. by tests). */
export type EncodeInfo = EffectDefOS50G['encode']

/** (FLAG, CAB) bytes of a slot (shared/README.md §3, patchfmt.slot_bytes). */
export function slotBytes(id: number, params: readonly number[], info: EncodeInfo | undefined): [number, number] {
  if (!id) return [0, 0]
  if (!info) throw new PatchEncodeErrorOS50G(`unknown effect id 0x${id.toString(16).padStart(8, '0')}`)
  const p8 = params[7] ?? 0
  // Amps: P8 is a cabinet index → 0 (checked on the pedal for B1Xon and "_" amps, LOG 4.3/4.3a);
  // the "_" amps' own default (cabKeep.p8) keeps the byte the pedal writes (0x51).
  const keep = info.cabKeep
  const cab = info.amp ? (keep && p8 === keep.p8 ? keep.byte : 0) : (info.nparams || 9) < 8 && p8 ? 0x40 : 0
  return [(info.flags << 1) & 0xff, cab]
}

const NAME_RE = /^[\x20-\x7e]{0,10}$/
const THRU: EncodableEffectOS50G = { on: true, id: 0, params: [0, 0, 0, 0, 0, 0, 0, 0, 0] }

/**
 * Builds the 146-byte Send Patch message from `base`, 146 bytes read from the
 * pedal: writes `effects` in slots 1..n and THRU after them, FLAG/CAB of every
 * slot, and the name if given. The chain length and the selected slot are not
 * changed: pass as many effects as the base's chain has. DSP-full bits are
 * cleared when a slot changed (the pedal computes them). Port of patchfmt.encode.
 */
export function encodePatchOS50G(
  base: ArrayLike<number>,
  effects: readonly EncodableEffectOS50G[],
  name?: string,
  info: (id: number) => EncodeInfo | undefined = (id) => findEffectOS50G(id)?.encode,
): Uint8Array {
  const before = decodePatchOS50G(base)
  const n = effects.length
  if (n < 1 || n > EFFECT_SLOTS_OS50G) throw new PatchEncodeErrorOS50G(`a patch has 1..6 effects, got ${n}`)
  if (n !== before.maxFx) throw new PatchEncodeErrorOS50G(`the base chain has ${before.maxFx} slots, got ${n} effects`)
  const out = Uint8Array.from(before.raw)
  let changed = false
  for (let f = 0; f < EFFECT_SLOTS_OS50G; f++) {
    const want = f < n ? effects[f] : THRU
    if (((want.id >>> 1) & 0x1f) === GUITAR_AMP_TYPE) throw new PatchEncodeErrorOS50G(`slot ${f + 1}: guitar amps are not supported`)
    const params = Array.from({ length: 9 }, (_, i) => want.params[i] ?? 0)
    const values = [want.on ? 1 : 0, want.id, ...params]
    values.forEach((v, p) => {
      if (!Number.isInteger(v) || v < 0) throw new PatchEncodeErrorOS50G(`slot ${f + 1} value ${p}: ${v}`)
      setBits(out, BITS_OS50G[f][p], v)
      if (getBits(out, BITS_OS50G[f][p]) !== v) throw new PatchEncodeErrorOS50G(`slot ${f + 1} value ${p} does not fit: ${v}`)
    })
    const [flag, cab] = slotBytes(want.id, params, info(want.id))
    setBits(out, byteSpans(FLAG_BYTE_OS50G[f]), flag)
    setBits(out, byteSpans(CAB_BYTE_OS50G[f]), cab)
    const old = before.effects[f]
    changed ||= old.on !== want.on || old.id !== want.id || old.params.some((v, i) => v !== params[i])
  }
  if (name !== undefined) {
    if (!NAME_RE.test(name)) throw new PatchEncodeErrorOS50G(`name must be ≤ 10 printable ASCII characters: ${JSON.stringify(name)}`)
    const padded = name.padEnd(10, ' ')
    NAME_OFFSETS_OS50G.forEach((o, i) => (out[o] = padded.charCodeAt(i)))
  }
  if (changed) out[DSP_OFFSET] &= ~0x3f & 0x7f
  if (out.length !== PATCH_LENGTH_OS50G) throw new PatchEncodeErrorOS50G('internal: wrong length')
  return out
}

/**
 * Bits the pedal sets on its own in the edit buffer: the selected slot (byte 130 bit 0,
 * 125 bit 3, 129 bit 6; they change when the user navigates the patch on the pedal) and
 * the DSP-full marks (129 bits 0-5, ms-tests LOG 3.4a).
 */
const PEDAL_BITS: Readonly<Record<number, number>> = { 125: 0x08, 129: 0x7f, 130: 0x01 }

/** Byte offsets where two 146-byte patches differ, apart from the bits the pedal sets itself. */
export function diffApartFromPedalBitsOS50G(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out: number[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = (a[i] ?? -1) ^ (b[i] ?? -1)
    if (x !== 0 && (x & ~(PEDAL_BITS[i] ?? 0)) !== 0) out.push(i)
  }
  return out
}

