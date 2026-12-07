/*
 * Save on the custom MS-50G OS firmware (3.10, 146-byte patches): the write
 * procedure validated by ms-tests on the user's pedal (shared/README.md §2,
 * LOG.md 3.2a-3.2f, tools/msmidi.py cmd_write_patch):
 *
 *   1. Program Change to the slot, wait ~1 s (the OS loads the effects);
 *   2. 0x28 with the 146 bytes;
 *   3. ask 0x29 every 0.5 s until the edit buffer is identical to what was sent
 *      (normally 0.6 s, at most 10 s). Storing earlier saves a half-loaded chain;
 *   4. only if identical: 0x32, then switch away and back and read again;
 *      if not identical: no 0x32; the original bytes go back to the edit buffer
 *      (CLAUDE.md rule 3: leaving a patch unsaved must leave it as it was).
 *
 * Every write needs an approval with its exact bytes (approvedWrites.ts): one
 * for [0x28 new, 0x32] and, only when the pedal changed what it got, one for
 * [0x28 original].
 */
import { withApprovedWrites, type WriteApproval } from '../transport/approvedWrites'
import { programChange, requestPatch, PATCH_SLOTS } from './messages'
import { diffOffsets, MidiSession, S3Error, type S3Context } from './s3'
import { isPatchDataOS50G } from './variant'
import { isStoreAck, sendPatch, storePatch } from './writeMessages'

export interface WriteTimingOS50G {
  /** Wait after each Program Change (the OS loads the effects). Reference: 1 s. */
  settleMs?: number
  /** Edit-buffer polling interval. Reference: 0.5 s. */
  pollMs?: number
  /** Give up waiting for the edit buffer to match after this. Reference: 10 s. */
  maxWaitMs?: number
  /** Wait for the Store acknowledgement. Reference: 4 s. */
  ackTimeoutMs?: number
}

export interface WriteResultOS50G {
  /** 0x32 was sent: the edit buffer matched what was sent. */
  stored: boolean
  /** How long the edit buffer took to match (or the time given up after). */
  waitedMs: number
  /** Store acknowledgement, if it arrived. */
  ack: number[] | null
  /** stored: the slot read back from memory. Not stored: the edit buffer as the pedal left it. */
  readBack: number[]
  /** Byte offsets where readBack differs from what was sent. */
  diff: number[]
  /** Not stored: the original bytes were put back in the edit buffer and read back identical. */
  restored?: boolean
}

export const saveApprovalOS50G = (slot: number, bytes: ArrayLike<number>, label: string): WriteApproval => ({
  label,
  writes: [sendPatch(bytes), storePatch(slot)],
})

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => diffOffsets(a, b).length === 0

/**
 * The validated save. `original` = the 146 bytes read from the slot before
 * editing (put back in the edit buffer if the pedal does not take `bytes`).
 */
export async function writeSlotOS50G(
  ctx: S3Context,
  slot: number,
  bytes: ArrayLike<number>,
  original: ArrayLike<number>,
  approval: WriteApproval,
  timing: WriteTimingOS50G = {},
): Promise<WriteResultOS50G> {
  if (!isPatchDataOS50G(bytes) || !isPatchDataOS50G(original)) throw new S3Error('the custom MS-50G OS needs 146-byte patches')
  const settleMs = timing.settleMs ?? 1000
  const pollMs = timing.pollMs ?? 500
  const maxWaitMs = timing.maxWaitMs ?? 10000
  const ackTimeoutMs = timing.ackTimeoutMs ?? 4000

  const io = withApprovedWrites(ctx.transport, approval)
  const s = new MidiSession(io, ctx.log, ctx.t0, ctx.opts)
  const readBuffer = async (what: string) => Array.from(await s.request(requestPatch(), isPatchDataOS50G, what))
  /** Polls the edit buffer until it equals `want` or maxWaitMs passes. */
  const waitFor = async (want: ArrayLike<number>) => {
    let waited = 0
    let edit: number[] = []
    while (waited < maxWaitMs) {
      await s.sleep(pollMs)
      waited += pollMs
      edit = await readBuffer(`edit buffer of patch ${slot + 1}`)
      if (same(edit, want)) break
    }
    return { edit, waited }
  }
  try {
    await s.send(programChange(slot))
    await s.sleep(settleMs)
    await s.send(sendPatch(bytes))
    const { edit, waited } = await waitFor(bytes)

    if (!same(edit, bytes)) {
      // Not stored. Put the original back in the edit buffer, with its own approval.
      s.close()
      const back = new MidiSession(
        withApprovedWrites(ctx.transport, { label: `Restore the edit buffer of patch ${slot + 1}`, writes: [sendPatch(original)] }),
        ctx.log,
        ctx.t0,
        ctx.opts,
      )
      try {
        await back.send(sendPatch(original))
        let restored = false
        for (let w = 0; w < maxWaitMs && !restored; w += pollMs) {
          await back.sleep(pollMs)
          restored = same(Array.from(await back.request(requestPatch(), isPatchDataOS50G, `edit buffer of patch ${slot + 1}`)), original)
        }
        return { stored: false, waitedMs: waited, ack: null, readBack: edit, diff: diffOffsets(bytes, edit), restored }
      } finally {
        back.close()
      }
    }

    const from = s.log.length
    await s.send(storePatch(slot))
    const findAck = () => s.log.slice(from).find((l) => l.dir === 'in' && isStoreAck(l.bytes))
    for (let w = 0; !findAck() && w < ackTimeoutMs; w += 100) await s.sleep(100)
    const ack = findAck()?.bytes ?? null
    if (io.pending() !== 0) throw new S3Error('approved writes were left unsent')
    // Read from memory, not the edit buffer: switch away and back.
    await s.send(programChange((slot + 1) % PATCH_SLOTS))
    await s.sleep(settleMs)
    await s.send(programChange(slot))
    await s.sleep(settleMs)
    const readBack = await readBuffer(`patch ${slot + 1}`)
    return { stored: true, waitedMs: waited, ack, readBack, diff: diffOffsets(bytes, readBack) }
  } finally {
    s.close()
  }
}
