/*
 * Bank backup file: the same "ms60b-capture/1" JSON written by the S1 and S3
 * pages, so any of those files can be restored. Raw patch messages as hex:
 * 105 bytes (factory MS-60B) or 146 bytes (custom MS-50G OS, firmware 3.x).
 */
import type { IdentityReply } from './messages'
import { PATCH_SLOTS } from './messages'
import { findEffect } from './describe'
import { decodePatch60B } from './patch60b'
import { decodePatchOS50G, findEffectOS50G } from './patchOS50G'
import { isPatchDataOS50G, PATCH_LENGTH_OS50G, type PedalVariant } from './variant'

export const BACKUP_FORMAT = 'ms60b-capture/1'

export interface BankBackup {
  identity?: IdentityReply
  capturedAt?: string
  /** Firmware the patches are for, from their length (all the same). */
  variant: PedalVariant
  /** Raw patch messages (105 or 146 bytes), index = slot. */
  patches: number[][]
}

export class BackupFileError extends Error {}

const toHex = (b: ArrayLike<number>) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join(' ')

export function toBackupJson(b: { identity: IdentityReply; originalProgram?: number; patches: ArrayLike<number>[] }, note: string): string {
  return JSON.stringify(
    {
      format: BACKUP_FORMAT,
      note,
      capturedAt: new Date().toISOString(),
      identity: b.identity,
      originalProgram: b.originalProgram,
      patches: b.patches.map(toHex),
    },
    null,
    2,
  )
}

/** Parses and validates a backup file. Throws BackupFileError with a message for the user. */
export function parseBackupJson(text: string): BankBackup {
  let j: { format?: unknown; patches?: unknown; identity?: IdentityReply; capturedAt?: string }
  try {
    j = JSON.parse(text)
  } catch {
    throw new BackupFileError('the file is not JSON')
  }
  if (j.format !== BACKUP_FORMAT) throw new BackupFileError(`unknown format (expected ${BACKUP_FORMAT})`)
  if (!Array.isArray(j.patches) || j.patches.length !== PATCH_SLOTS) throw new BackupFileError(`it must have ${PATCH_SLOTS} patches`)
  const hex = (h: unknown) => (typeof h === 'string' ? h.trim().split(/\s+/).map((x) => parseInt(x, 16)) : [])
  const variant: PedalVariant = isPatchDataOS50G(hex(j.patches[0])) ? 'os50g' : 'ms60b'
  const patches = j.patches.map((h, i) => {
    const bytes = hex(h)
    if (isPatchDataOS50G(bytes) !== (variant === 'os50g')) throw new BackupFileError('it mixes patches of the factory MS-60B firmware (105 bytes) and of the custom MS-50G OS (146 bytes)')
    try {
      if (variant === 'os50g') decodePatchOS50G(bytes)
      else decodePatch60B(bytes)
    } catch {
      throw new BackupFileError(`patch ${i + 1} is not valid`)
    }
    return bytes
  })
  return { identity: j.identity, capturedAt: j.capturedAt, variant, patches }
}

/** Why a backup cannot be restored on this pedal (other firmware), or null. */
export function backupMismatch(backup: Pick<BankBackup, 'variant'>, pedal: PedalVariant): string | null {
  if (backup.variant === pedal) return null
  const what = (v: PedalVariant) => (v === 'os50g' ? 'the custom MS-50G OS (146-byte patches)' : 'the factory MS-60B firmware (105-byte patches)')
  return `the backup is for ${what(backup.variant)}, but the pedal runs ${what(pedal)}, so it cannot be restored on it`
}

export interface RestoreItem {
  slot: number
  /** Name now in the pedal (as the app knows it). */
  now: string
  /** Name in the backup. */
  backup: string
  /** Effect chains, e.g. "RackComp · OptComp · SuperB", to tell apart slots with the same name. */
  nowChain: string
  backupChain: string
}

const decode = (b: ArrayLike<number>) => (b.length === PATCH_LENGTH_OS50G ? decodePatchOS50G(b) : decodePatch60B(b))
const effectName = (id: number) => findEffectOS50G(id)?.name ?? findEffect(id)?.name ?? '?'
const chain = (b: ArrayLike<number>) => {
  const d = decode(b)
  return d.effects
    .slice(0, Math.max(1, d.maxFx))
    .map((e) => effectName(e.id))
    .join(' · ')
}

/** Slots whose bytes differ between what the pedal holds and the backup. */
export function restorePlan(current: readonly (ArrayLike<number> | null)[], backup: readonly ArrayLike<number>[]): RestoreItem[] {
  return backup.flatMap((b, slot) => {
    const c = current[slot]
    const same = !!c && c.length === b.length && Array.from(b).every((v, i) => v === c[i])
    if (same) return []
    return [{ slot, now: c ? decode(c).name : '?', backup: decode(b).name, nowChain: c ? chain(c) : '?', backupChain: chain(b) }]
  })
}
