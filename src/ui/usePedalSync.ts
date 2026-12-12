import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react'
import { bankReducer, isDirty, type BankAction, type BankState } from '../model/bank'
import { patchFromDevice } from '../model/fromDevice'
import { chainLengthText, encodeForOS50G, OS50G_CHAIN } from '../model/encodeOS50G'
import { liveMessages, toEncodable } from '../model/liveDiff'
import { patchesEqual, type Patch } from '../model/patch'
import { encodePatch60B } from '../protocol/patch60b'
import { decodePatchOS50G } from '../protocol/patchOS50G'
import { WrongPatchError, type PedalSession } from '../protocol/pedalSession'
import { isPatchDataFor, isPatchDataOS50G } from '../protocol/variant'
import { diffOffsets } from '../protocol/s3'
import type { BankCapture } from '../protocol/scanBank'
import { clearPending, readPending, writePending, type PendingRestore } from './pendingRestore'

export interface Conflict {
  index: number
  patch: Patch
  raw: number[]
}

/** Delay after the last knob event on the pedal before re-reading its buffer. */
const SETTLE_MS = 500
/** Live sends are coalesced to at most one batch per this interval (g200kg uses 80 ms). */
const LIVE_THROTTLE_MS = 80
/** How often the pedal's edit buffer is re-read to catch changes it does not announce. */
const BUFFER_POLL_MS = 1000

/**
 * Keeps the editor and the pedal in step (spec §3).
 *
 * Live listening ON: what is edited is sent to the pedal's edit buffer (0x31
 * for parameters of effects 1-3, 0x28 otherwise). The pedal keeps its buffer
 * in the slot when it leaves the patch, so before leaving a patch with
 * unsaved changes the original bytes are sent back, and the slot is re-read
 * to check. Changing patch on the pedal is followed and the slot left behind
 * is restored. Knob turns on the pedal become part of the working copy.
 *
 * Live listening OFF: nothing is sent while editing; knob turns on the pedal
 * with unsaved changes here are a conflict.
 *
 * Save (both): C0, 0x28, 0x32, ack, read back.
 *
 * Compare (spec §12, P5): `heard` is the patch to play instead of the working
 * copy of the open patch (the saved version or another patch, whole or for one
 * effect, P6), or null. Another patch is encoded over the open slot's bytes and
 * goes to its buffer only: no Program Change, no Store.
 * With Live on it goes to the edit buffer through the same path as an edit;
 * with Live off nothing is sent. The working copy is never changed by it, and
 * leaving the patch restores the original as always.
 */
export function usePedalSync(pedal: PedalSession | undefined, state: BankState, dispatch: Dispatch<BankAction>, live: boolean, heard: Patch | null = null) {
  const [pedalProgram, setPedalProgram] = useState<number | null>(pedal?.activeProgram ?? null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPendingState] = useState<PendingRestore | null>(null)

  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  })
  /**
   * Dispatch and update the state mirror right away, so code that runs before
   * the next render (pedal operations, polling) never reads the previous
   * version. Found in the usability test: a stale device copy after a restore
   * left a false "unsaved changes" note that offered to undo the restore.
   */
  const act = useCallback(
    (a: BankAction) => {
      stateRef.current = bankReducer(stateRef.current, a)
      dispatch(a)
    },
    [dispatch],
  )
  const liveRef = useRef(live)
  const heardRef = useRef<{ slot: number; patch: Patch } | null>(null)
  useEffect(() => {
    liveRef.current = live
    heardRef.current = heard ? { slot: state.current, patch: heard } : null
  })

  /** What the pedal's edit buffer holds, as far as the app knows. */
  const bufferRef = useRef<{ slot: number; patch: Patch } | null>(
    pedal && pedal.activeProgram !== null ? { slot: pedal.activeProgram, patch: state.slots[pedal.activeProgram].device } : null,
  )
  const movedByPedalRef = useRef<number | null>(null)
  const prevCurrentRef = useRef(state.current)

  // One pedal operation at a time, in order.
  const chainRef = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = useCallback((what: string | null, fn: () => Promise<void>) => {
    const run = async () => {
      if (what) setBusy(what)
      try {
        await fn()
      } catch (e) {
        if (!(e instanceof WrongPatchError)) setError((e as Error).message)
      } finally {
        if (what) setBusy(null)
      }
    }
    const p = chainRef.current.then(run)
    chainRef.current = p
    return p
  }, [])

  const bufferDirty = (slot: number) => {
    const b = bufferRef.current
    return !!b && b.slot === slot && !patchesEqual(b.patch, stateRef.current.slots[slot].device)
  }
  const notePending = (slot: number) => {
    const s = stateRef.current.slots[slot]
    if (!s.raw || readPending()?.slot === slot) return
    writePending({ slot, name: s.device.name, raw: s.raw, at: new Date().toISOString() })
  }

  /** Sends the working copy of `slot` (or what a comparison plays instead) to the buffer (pedal must be on `slot`). */
  const pushWorking = async (p: PedalSession, slot: number) => {
    const s = stateRef.current.slots[slot]
    const b = bufferRef.current
    if (!s.raw || !b || b.slot !== slot) return
    const h = heardRef.current
    const target = h && h.slot === slot && slot === stateRef.current.current ? h.patch : s.working
    const msgs = liveMessages(b.patch, target, s.raw)
    if (!msgs.length) return
    notePending(slot)
    await p.sendLive(slot, msgs)
    bufferRef.current = { slot, patch: target }
    if (patchesEqual(target, s.device)) clearPending(slot)
  }

  /** Puts the original bytes back in the buffer of `slot` (pedal must be on `slot`). */
  const restoreBuffer = async (p: PedalSession, slot: number) => {
    const s = stateRef.current.slots[slot]
    if (!s.raw || !bufferDirty(slot)) return
    await p.sendLive(slot, [Uint8Array.from(s.raw)], `Restore patch ${slot + 1}`)
    bufferRef.current = { slot, patch: s.device }
  }

  /** Checks that `slot` holds its original bytes. */
  const verifySlot = async (p: PedalSession, slot: number) => {
    const s = stateRef.current.slots[slot]
    if (!s.raw) return
    const back = await p.readSlot(slot)
    if (diffOffsets(back, s.raw).length) {
      throw new Error(`Patch ${slot + 1} did not go back to its original version. Check it on the pedal.`)
    }
    clearPending(slot)
  }

  // Offer to restore a slot left edited by a previous session that ended abruptly.
  useEffect(() => {
    if (!pedal?.variant) return
    const p = readPending()
    if (!p) return
    // A note left by the other firmware (105 vs 146 bytes) cannot be written back here.
    if (!isPatchDataFor(pedal.variant)(p.raw)) return clearPending(p.slot)
    const now = stateRef.current.slots[p.slot]?.raw
    if (now && diffOffsets(now, p.raw).length === 0) clearPending(p.slot)
    else setPendingState(p)
  }, [pedal])

  // Live: send edits of the current patch, coalesced.
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const working = state.slots[state.current].working
  useEffect(() => {
    if (!pedal || !live || bufferRef.current?.slot !== stateRef.current.current) return
    if (timerRef.current) return
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      void enqueue(null, async () => {
        const slot = stateRef.current.current
        if (liveRef.current && pedal.activeProgram === slot) await pushWorking(pedal, slot)
      })
    }, LIVE_THROTTLE_MS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, heard, live, pedal, enqueue])

  // Live: changing patch (from the app, or following the pedal).
  useEffect(() => {
    const prev = prevCurrentRef.current
    const next = state.current
    if (prev === next) return
    prevCurrentRef.current = next
    if (!pedal || !liveRef.current) return
    const byPedal = movedByPedalRef.current === next
    movedByPedalRef.current = null
    void enqueue(`Switching to patch ${String(next + 1).padStart(2, '0')}…`, async () => {
      if (bufferDirty(prev)) {
        // The pedal keeps the buffer when it leaves a patch: put the original back first.
        if (byPedal) await pedal.select(prev)
        await restoreBuffer(pedal, prev)
        await pedal.select(next)
        await verifySlot(pedal, prev)
      } else if (!byPedal) {
        await pedal.select(next)
      }
      bufferRef.current = { slot: next, patch: stateRef.current.slots[next].device }
      setPedalProgram(pedal.activeProgram)
      await pushWorking(pedal, next)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.current, pedal, enqueue])

  // Live switched on/off.
  const firstLive = useRef(true)
  useEffect(() => {
    if (firstLive.current) {
      firstLive.current = false
      return
    }
    if (!pedal) return
    const slot = stateRef.current.current
    void enqueue(live ? 'Turning Live on…' : 'Putting the original patch back on the pedal…', async () => {
      if (live) {
        await pedal.select(slot)
        setPedalProgram(pedal.activeProgram)
        bufferRef.current = { slot, patch: stateRef.current.slots[slot].device }
        await pushWorking(pedal, slot)
      } else if (pedal.activeProgram === slot) {
        await restoreBuffer(pedal, slot)
        clearPending(slot)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, pedal, enqueue])

  /** What the pedal's buffer holds for its active patch was changed on the pedal: take it. */
  const applyPedalBuffer = (index: number, raw: number[]) => {
    const patch = patchFromDevice(raw)
    lastSeenRef.current = { slot: index, patch }
    const slot = stateRef.current.slots[index]
    if (liveRef.current) {
      if (index !== stateRef.current.current) return
      bufferRef.current = { slot: index, patch }
      if (!patchesEqual(patch, slot.device)) notePending(index)
      // Comparing: the buffer holds the saved version, not the working copy. A knob turned on
      // the pedal now must not replace the edits; it is dropped when the comparison ends.
      if (heardRef.current) return
      act({ type: 'setWorking', index, patch })
    } else if (isDirty(slot)) setConflict({ index, patch, raw })
    else act({ type: 'loadSlot', index, patch, raw, mode: 'replace' })
  }
  const lastSeenRef = useRef<{ slot: number; patch: Patch } | null>(null)

  // The pedal does not report every change made on it (found: switching effect 4
  // on/off sends nothing), so its buffer is also re-read periodically (0x29, read only).
  useEffect(() => {
    if (!pedal) return
    const id = setInterval(() => {
      if (timerRef.current) return // app edits not sent yet: compare later
      void enqueue(null, async () => {
        const index = pedal.activeProgram
        if (index === null) return
        if (liveRef.current && index !== stateRef.current.current) return
        const raw = await pedal.readSlot(index)
        const patch = patchFromDevice(raw)
        const expected = liveRef.current && bufferRef.current?.slot === index ? bufferRef.current.patch : stateRef.current.slots[index].device
        const seen = lastSeenRef.current
        const alreadyHandled = seen?.slot === index && patchesEqual(seen.patch, patch)
        lastSeenRef.current = { slot: index, patch }
        if (patchesEqual(patch, expected) || alreadyHandled) return
        applyPedalBuffer(index, raw)
      })
    }, BUFFER_POLL_MS)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedal, enqueue])

  // Events from the pedal.
  useEffect(() => {
    if (!pedal) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const reread = () =>
      enqueue(null, async () => {
        const index = pedal.activeProgram
        if (index === null) return
        applyPedalBuffer(index, await pedal.readSlot(index))
      })
    const off = pedal.onEvent((e) => {
      if (e.type === 'program') {
        setPedalProgram(e.slot)
        if (liveRef.current && e.slot !== stateRef.current.current) {
          movedByPedalRef.current = e.slot
          act({ type: 'followPedal', index: e.slot })
        }
      } else {
        clearTimeout(timer)
        timer = setTimeout(reread, SETTLE_MS)
      }
    })
    return () => {
      clearTimeout(timer)
      off()
    }
    // applyPedalBuffer reads refs only; re-subscribing on every render is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedal, act, enqueue])

  // Closing the page with live changes: best-effort restore of the buffer.
  useEffect(() => {
    if (!pedal) return
    const h = () => {
      const b = bufferRef.current
      if (!b || !bufferDirty(b.slot)) return
      const raw = stateRef.current.slots[b.slot].raw
      if (raw) pedal.emergencyRestore(b.slot, raw)
    }
    window.addEventListener('pagehide', h)
    return () => window.removeEventListener('pagehide', h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedal])

  const revert = () => {
    if (!pedal) {
      act({ type: 'revert' })
      return Promise.resolve()
    }
    const index = stateRef.current.current
    return enqueue('Reading the patch from the pedal…', async () => {
      setError(null)
      if (liveRef.current && pedal.activeProgram === index) await restoreBuffer(pedal, index)
      const raw = await pedal.readSlot(index)
      const patch = patchFromDevice(raw)
      act({ type: 'loadSlot', index, patch, raw, mode: 'replace', undoable: true })
      if (pedal.activeProgram === index) bufferRef.current = { slot: index, patch }
      if (conflict?.index === index) setConflict(null)
      const original = stateRef.current.slots[index].raw
      if (original && diffOffsets(raw, original).length === 0) clearPending(index)
    })
  }

  /**
   * Custom MS-50G OS: writes bytes to a slot with the validated sequence
   * (PedalSession.saveOS50G). Only chains of 6, both what is written and what
   * the slot holds now (other lengths are not tested). Throws if not stored.
   */
  const writeOS50G = async (slot: number, bytes: readonly number[] | Uint8Array) => {
    if (!pedal) throw new Error('No pedal connected.')
    const original = stateRef.current.slots[slot].raw
    if (!original) throw new Error('No bytes were read from the pedal for this patch.')
    if (!isPatchDataOS50G(bytes)) throw new Error('Not a patch of the custom MS-50G OS (146 bytes).')
    const now = decodePatchOS50G(original).maxFx
    if (now !== OS50G_CHAIN) throw new Error(chainLengthText(now))
    const n = decodePatchOS50G(bytes).maxFx
    if (n !== OS50G_CHAIN) throw new Error(`The patch to write has a chain of ${n} slot${n === 1 ? '' : 's'}. On the custom MS-50G OS the editor writes only chains of ${OS50G_CHAIN} for now.`)
    const w = await pedal.saveOS50G(slot, bytes, original)
    if (!w.stored) {
      throw new Error(
        `The pedal changed the patch it got (bytes ${w.diff.join(', ')}), so it was not saved. ` +
          (w.restored ? `Patch ${slot + 1} on the pedal is as it was.` : `Putting the original back could not be confirmed: check patch ${slot + 1} on the pedal.`),
      )
    }
    return w
  }

  /** Writes the working copy of the current patch. Resolves true when the read-back matches. */
  const save = async (): Promise<boolean> => {
    if (!pedal) {
      act({ type: 'save' })
      return true
    }
    const index = stateRef.current.current
    let ok = false
    await enqueue(`Saving to ${String(stateRef.current.current + 1).padStart(2, '0')}…`, async () => {
      setError(null)
      const s = stateRef.current.slots[index]
      if (!s.raw) throw new Error('No bytes were read from the pedal for this patch.')
      const back = pedal.activeProgram
      let r: { readBack: number[]; diff: number[] }
      if (pedal.variant === 'os50g') {
        r = await writeOS50G(index, encodeForOS50G(s.raw, s.working))
      } else {
        r = await pedal.save(index, encodePatch60B(s.raw, toEncodable(s.working)))
      }
      if (r.diff.length) throw new Error(`Saved, but reading it back differs at bytes ${r.diff.join(', ')}.`)
      const patch = patchFromDevice(r.readBack)
      act({ type: 'loadSlot', index, patch, raw: r.readBack, mode: 'replace' })
      bufferRef.current = { slot: index, patch }
      clearPending(index)
      ok = true
      // Live off: the app does not move the pedal, so go back to where it was.
      if (!liveRef.current && back !== null && back !== index) await pedal.select(back)
      setPedalProgram(pedal.activeProgram)
    })
    return ok
  }

  const dirtySlots = () => stateRef.current.slots.flatMap((s, i) => (isDirty(s) ? [i + 1] : []))

  /**
   * Reads the 50 patches again (read only) and refreshes the device copies.
   * Refused while there are unsaved changes: in live mode they are in the
   * pedal's buffer, and walking through the patches would keep them.
   */
  const backupBank = async (onProgress?: (slot: number) => void): Promise<BankCapture | null> => {
    if (!pedal) return null
    const dirty = dirtySlots()
    if (dirty.length) throw new Error(`Save or revert the patches with unsaved changes first: ${dirty.join(', ')}.`)
    const out: { cap: BankCapture | null } = { cap: null }
    await enqueue('Reading the bank…', async () => {
      setError(null)
      const cap = await pedal.scan(onProgress)
      out.cap = cap
      cap.patches.forEach((raw, index) => {
        const old = stateRef.current.slots[index].raw
        if (!old || diffOffsets(old, raw).length) act({ type: 'loadSlot', index, patch: patchFromDevice(raw), raw, mode: 'replace' })
      })
      const a = pedal.activeProgram
      if (a !== null) bufferRef.current = { slot: a, patch: patchFromDevice(cap.patches[a]) }
      setPedalProgram(a)
    })
    if (!out.cap) throw new Error('Could not read the bank.')
    return out.cap
  }

  /**
   * Writes the chosen slots from a backup (C0, 0x28, 0x32, ack, read back each;
   * on the custom MS-50G OS the validated sequence of writeOS50G)
   * and returns to the patch the pedal was on. Stops between slots when
   * `cancelled()` is true. Refused while there are unsaved changes.
   */
  const restoreBank = async (
    backup: readonly number[][],
    slots: readonly number[],
    onProgress: (done: number, slot: number) => void,
    cancelled: () => boolean,
    label = 'Restoring the bank…',
  ) => {
    const results: { slot: number; ok: boolean; message?: string }[] = []
    if (!pedal) return results
    const dirty = dirtySlots()
    if (dirty.length) throw new Error(`Save or revert the patches with unsaved changes first: ${dirty.join(', ')}.`)
    await enqueue(label, async () => {
      setError(null)
      const back = liveRef.current ? stateRef.current.current : pedal.activeProgram
      try {
        for (const [k, slot] of slots.entries()) {
          if (cancelled()) break
          onProgress(k, slot)
          try {
            const r = pedal.variant === 'os50g' ? await writeOS50G(slot, backup[slot]) : await pedal.save(slot, backup[slot])
            act({ type: 'loadSlot', index: slot, patch: patchFromDevice(r.readBack), raw: r.readBack, mode: 'replace' })
            if (!r.diff.length) clearPending(slot)
            results.push(r.diff.length ? { slot, ok: false, message: `reading it back differs at bytes ${r.diff.join(', ')}` } : { slot, ok: true })
          } catch (e) {
            results.push({ slot, ok: false, message: (e as Error).message })
          }
        }
      } finally {
        if (back !== null) await pedal.select(back)
        const a = pedal.activeProgram
        if (a !== null) bufferRef.current = { slot: a, patch: stateRef.current.slots[a].device }
        setPedalProgram(a)
      }
    })
    return results
  }

  const resolveConflict = (keep: 'pedal' | 'mine') => {
    if (!conflict) return
    act({ type: 'loadSlot', index: conflict.index, patch: conflict.patch, raw: conflict.raw, mode: keep === 'pedal' ? 'replace' : 'deviceOnly' })
    setConflict(null)
  }

  const restorePending = () => {
    const p = pending
    if (!pedal || !p) return Promise.resolve()
    return enqueue(`Restoring patch ${p.slot + 1}…`, async () => {
      const back = pedal.activeProgram
      const r = pedal.variant === 'os50g' ? await writeOS50G(p.slot, p.raw) : await pedal.save(p.slot, p.raw)
      if (r.diff.length) throw new Error(`Reading patch ${p.slot + 1} back differs at bytes ${r.diff.join(', ')}.`)
      act({ type: 'loadSlot', index: p.slot, patch: patchFromDevice(r.readBack), raw: r.readBack, mode: 'replace' })
      clearPending(p.slot)
      setPendingState(null)
      if (back !== null && back !== p.slot) await pedal.select(back)
      bufferRef.current = pedal.activeProgram === null ? null : { slot: pedal.activeProgram, patch: stateRef.current.slots[pedal.activeProgram].device }
    })
  }
  const dismissPending = () => {
    clearPending()
    setPendingState(null)
  }

  return { pedalProgram, conflict, resolveConflict, revert, save, busy, error, pending, restorePending, dismissPending, backupBank, restoreBank }
}

export { chainLengthText, encodeForOS50G, OS50G_CHAIN } from '../model/encodeOS50G'

