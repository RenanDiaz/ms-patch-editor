/*
 * Which firmware family the connected pedal runs. Both answer the identity
 * request with device id 0x5F (MS-60B):
 *  - 'ms60b': Zoom's own MS-60B firmware (2.10 measured), 4 effects, 105-byte patches.
 *  - 'os50g': the user's custom firmware (MS-50G OS on the MS-60B), version 3.10,
 *    6 effects, 146-byte patches. Source: ms-tests shared/README.md §1 (identity
 *    F0 7E 00 06 02 52 5F 00 00 00 33 2E 31 30 F7 and 50 reads of 146 bytes).
 *
 * The app can only edit 'ms60b' today. On 'os50g' a 105-byte write leaves the
 * patch as garbage (shared/README.md §7), so writes are refused for it.
 */
import type { IdentityReply } from './messages'
import { DEVICE_ID_60B, isPatchData60B, PATCH_LENGTH_60B } from './patch60b'

export type PedalVariant = 'ms60b' | 'os50g'

export const PATCH_LENGTH_OS50G = 146

/** devid 0x5F and version ≥ 3 → OS50G; other 0x5F → factory MS-60B; anything else → null. */
export function variantOf(id: Pick<IdentityReply, 'manufacturer' | 'deviceId' | 'firmware'>): PedalVariant | null {
  if (id.manufacturer !== 0x52 || id.deviceId !== DEVICE_ID_60B) return null
  return id.firmware >= 3 ? 'os50g' : 'ms60b'
}

export const patchLengthOf = (v: PedalVariant): number => (v === 'os50g' ? PATCH_LENGTH_OS50G : PATCH_LENGTH_60B)

/** Is this a complete OS50G patch-data message (F0 52 00 5F 28 … F7, 146 bytes)? */
export function isPatchDataOS50G(msg: ArrayLike<number>): boolean {
  return (
    msg.length === PATCH_LENGTH_OS50G &&
    msg[0] === 0xf0 &&
    msg[1] === 0x52 &&
    msg[2] === 0x00 &&
    msg[3] === DEVICE_ID_60B &&
    msg[4] === 0x28 &&
    msg[PATCH_LENGTH_OS50G - 1] === 0xf7
  )
}

/** The patch-data predicate for a variant: a reply of the other length is not accepted. */
export const isPatchDataFor = (v: PedalVariant): ((msg: ArrayLike<number>) => boolean) =>
  v === 'os50g' ? isPatchDataOS50G : isPatchData60B

/**
 * Live listening and restore-on-close (edit buffer writes, 0x28/0x31): both. On the custom OS
 * measured with the S4 test (docs/plan-escucha-en-vivo-os50g.md): 0x31 on slots 1-3, 0x28 waits
 * until the pedal has loaded it (PedalSession.sendLive).
 */
export const canWrite = (v: PedalVariant | null): boolean => v === 'ms60b' || v === 'os50g'

/** Save: both. On the custom OS only with the validated sequence (writeOS50G.ts). */
export const canSave = (v: PedalVariant | null): boolean => v === 'ms60b' || v === 'os50g'

/** Text for the user when a pedal variant cannot be edited yet. */
export function variantLabel(v: PedalVariant, version: string): string {
  return v === 'os50g' ? `MS-60B with the custom MS-50G OS (firmware ${version}, 6 effects per patch)` : `MS-60B (firmware ${version})`
}

/** Refused because the connected firmware is not one this page or operation supports. Nothing was sent. */
export class UnsupportedFirmwareError extends Error {}

/** For pages that decode 105-byte patches: throws on any variant but the factory MS-60B. */
export function requireFactoryFirmware(cap: { variant: PedalVariant; identity: { version: string } }, what: string): void {
  if (cap.variant === 'ms60b') return
  throw new UnsupportedFirmwareError(`This pedal is an ${variantLabel(cap.variant, cap.identity.version)}. ${what} only supports the factory MS-60B firmware.`)
}
