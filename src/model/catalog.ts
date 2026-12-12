import { EFFECTS_60B } from '../protocol/effects60b.generated'
import { EFFECTS_OS50G } from '../protocol/effectsOS50G.generated'
import type { EffectDef, ParamDef } from '../protocol/effectTypes'

/**
 * Effect categories as printed in the Zoom MS-60B manual, "Effect Types"
 * (pp. 24-28). g200kg groups map onto them; for firmware-1 effects the counts
 * match the manual (DYN/FLTR 19, OD/DIST 11, AMP 6, MOD/SFX 14, DLY/REV 8).
 */
export const CATEGORIES = ['DYN/FLTR', 'OD/DIST', 'AMP', 'MOD/SFX', 'DLY/REV'] as const
export type Category = (typeof CATEGORIES)[number]

const GROUP_TO_CATEGORY: Record<string, Category | undefined> = {
  COMP: 'DYN/FLTR',
  FILTER: 'DYN/FLTR',
  DRIVE: 'OD/DIST',
  AMP: 'AMP',
  MOD: 'MOD/SFX',
  SFX: 'MOD/SFX',
  DELAY: 'DLY/REV',
  REVERB: 'DLY/REV',
}

export const THRU_ID = 0

/**
 * Effect names: g200kg's effectslist.js. All 142 MS-60B names (58 firmware 1,
 * 84 firmware 2) were checked on 2026-11-22 against Zoom's official
 * "Effect Types and Parameters (Ver.2)", docs/E_MS-60B_FX-list_v2.pdf.
 */
export interface CatalogEffect extends EffectDef {
  category: Category | null
}

export const CATALOG: readonly CatalogEffect[] = EFFECTS_60B.map((e) => ({
  ...e,
  category: GROUP_TO_CATEGORY[e.group] ?? null,
}))

/** Firmware 3.x on device 0x5F = the custom MS-50G OS (6 effects per patch, 146-byte patches). See protocol/variant.ts. */
export const isOS50G = (firmware: number): boolean => firmware >= 3

const BY_60B_ID = new Map(CATALOG.map((e) => [e.id, e]))

/**
 * Effects of the custom MS-50G OS firmware (ms-tests shared/effects.json): each
 * one is the matching MS-60B effect (names, display, help texts) with the id,
 * category and browser order the custom firmware uses. Parameter maxima and
 * defaults are the table's (checked against the installed ZDLs). The 12 bass
 * amps store the cabinet as an index 0..12 into their own name list; the 6 "_"
 * amps of the 60B also load with a 60B-style value the pedal writes itself; it
 * means the 60B cabinet (the pedal shows "FLIP" for Flip Top's 80, LOG 4.3a). It
 * is offered as "<cabinet> (60B)", next to the same cabinet by index, and is the
 * amp's default. FD Combo
 * (a guitar amp with no MS-60B equivalent) is left out: the encoder refuses it.
 */
export const CATALOG_OS50G: readonly CatalogEffect[] = EFFECTS_OS50G.flatMap((o) => {
  const base = o.ms60bId === null ? undefined : BY_60B_ID.get(o.ms60bId)
  if (!base) return []
  const params: ParamDef[] = base.params.map((p, i) => {
    const t = o.params[i]
    if (i === 7 && o.cab) {
      const pd = o.cab.pedalDefault
      return {
        name: p.name,
        // A "_" amp starts at the value the pedal writes when it loads one (LOG 4.3): its 60B cabinet (LOG 4.3a).
        def: pd ? pd.p8 : o.cab.defaultIndex,
        range: { kind: 'linear', max: o.cab.names.length - 1 },
        disp: o.cab.names,
        ...(pd && { extraLabels: { [pd.p8]: `${pd.ms60bName} (60B)` } }),
      }
    }
    if (!t || t.max === null || p.range.kind === 'cab') return p
    return { ...p, def: t.def, range: { kind: 'linear', max: t.max } }
  })
  return [{ ...base, id: o.id, order: o.order, minFirmware: 3, category: o.category as Category, params }]
}).sort((a, b) => CATEGORIES.indexOf(a.category!) - CATEGORIES.indexOf(b.category!) || a.order - b.order)

const BY_ID = new Map<number, CatalogEffect>(CATALOG.map((e) => [e.id, e]))
// Ids the custom firmware gave to 26 bass amps/drives/preamps are new (no clash with
// MS-60B ids, checked by test); the other 114 keep the MS-60B id and only differ in
// browser order, which effectsForFirmware gives.
const BY_ID_OS50G = new Map<number, CatalogEffect>(CATALOG_OS50G.map((e) => [e.id, e]))
const TO_60B_ID = new Map(EFFECTS_OS50G.flatMap((o) => (o.ms60bId === null ? [] : [[o.id, o.ms60bId] as const])))

/** Effect by id. The 114 ids both firmwares share have the same parameters (checked by test), so no firmware is needed. */
export function getEffect(id: number): CatalogEffect | undefined {
  return BY_ID.get(id) ?? BY_ID_OS50G.get(id)
}

/** The MS-60B id of an effect (the same id, or the one a custom-firmware effect had); keys of effectInfo / paramInfo. */
export const ms60bIdOf = (id: number): number => TO_60B_ID.get(id) ?? id

/** Effects selectable on a pedal with this firmware, in g200kg's order (custom firmware: the pedal's browser order). */
export function effectsForFirmware(firmware: number): CatalogEffect[] {
  if (isOS50G(firmware)) return [...CATALOG_OS50G]
  return CATALOG.filter((e) => e.id !== THRU_ID && e.minFirmware <= Math.floor(firmware))
}

/** Effect slots per patch: 4 on the MS-60B, 6 on the custom MS-50G OS. */
export const maxBlocksFor = (firmware: number): number => (isOS50G(firmware) ? 6 : 4)

/**
 * Estimated DSP share of one effect, 0..1 (g200kg: 1 / dsp; index.html DispPatch).
 * This is g200kg's estimate, not a Zoom figure; the pedal's own "DSP full" bits
 * are the authority once a patch has been sent to it (S3).
 */
export function dspShare(id: number): number {
  const e = getEffect(id)
  return e ? 1 / e.dsp : 0
}
