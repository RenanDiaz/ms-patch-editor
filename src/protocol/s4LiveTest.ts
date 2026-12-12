/*
 * S4: live-listening test on the custom MS-50G OS (firmware 3.10). Plan and
 * exact bytes: docs/plan-escucha-en-vivo-os50g.md. Every step that writes has its
 * own approval (withApprovedWrites) with the exact messages; nothing here sends
 * Store (0x32). Reads use readOnly().
 */
import type { MidiMessage } from '../transport/MidiTransport'
import { withApprovedWrites, type WriteApproval } from '../transport/approvedWrites'
import { readOnly, toHex } from '../transport/readOnlyGuard'
import { EFFECTS_OS50G } from './effectsOS50G.generated'
import { parameterEditEnable, parseProgramChange, programChange, requestCurrentProgram, requestPatch } from './messages'
import { decodePatchOS50G, encodePatchOS50G, type EncodableEffectOS50G } from './patchOS50G'
import { diffOffsets, MidiSession, S3Error, type S3Context } from './s3'
import { isPatchDataOS50G } from './variant'
import { parameterEdit, sendPatch } from './writeMessages'

/** Patch 24 «Compressor» (0-based 23), as read in ms-tests backup/post-restore-poweroff/bank-20261206-225903.json. */
export const S4_SLOT = 23
export const S4_ORIG_HEX =
  'f0 52 00 5f 28 00 21 00 00 02 05 14 00 00 32 60 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 40 18 0f 43 00 6f 6d 70 72 65 73 73 00 6f 72 00 f7'
const ORIG = S4_ORIG_HEX.split(' ').map((x) => parseInt(x, 16))

/** The 5 light effects added after RackComp for the 6-slot chain (defaults from shared/effects.json). */
const EXTRA = ['Ba GEQ', 'Ba PEQ', 'M Comp', 'ZNR', 'Ba Boost']
export const S4_C6_NAME = 'LiveTest6'

export interface S4Edit {
  slot: number
  effect: string
  from: number
  to: number
  up: Uint8Array
  back: Uint8Array
  /** What the buffer should hold after `up` (C6 with this knob changed). */
  expectUp: number[]
}

export interface S4Plan {
  orig: number[]
  c6: number[]
  c6Effects: EncodableEffectOS50G[]
  edits: S4Edit[]
}

/** C6 and the 12 Parameter Edits, built from ORIG (the doc lists the same bytes; a test checks it). */
export function s4Plan(): S4Plan {
  const rack = decodePatchOS50G(ORIG).effects[0]
  const extra = EXTRA.map((n) => {
    const e = EFFECTS_OS50G.find((x) => x.name === n)
    if (!e) throw new Error(`effect ${n} not in the table`)
    return e
  })
  const c6Effects: EncodableEffectOS50G[] = [
    { on: rack.on, id: rack.id, params: rack.params },
    ...extra.map((e) => ({ on: true, id: e.id, params: e.params.map((p) => p.def) })),
  ]
  const c6 = Array.from(encodePatchOS50G(ORIG, c6Effects, S4_C6_NAME))
  const names = ['RackComp', ...EXTRA]
  const edits = c6Effects.map((f, slot) => {
    const from = f.params[0]
    const to = from + 1
    const changed = c6Effects.map((g, i) => (i === slot ? { ...g, params: g.params.map((v, j) => (j === 0 ? to : v)) } : g))
    return {
      slot,
      effect: names[slot],
      from,
      to,
      up: parameterEdit(slot, 2, to),
      back: parameterEdit(slot, 2, from),
      expectUp: Array.from(encodePatchOS50G(c6, changed, S4_C6_NAME)),
    }
  })
  return { orig: ORIG, c6, c6Effects, edits }
}

/** Bytes that only say which slot is selected on the pedal (curFx: byte 130 bit 0, 125 bit 3, 129 bit 6). */
const SELECTED: Record<number, number> = { 125: 0x08, 129: 0x40, 130: 0x01 }
/** Differences between two 146-byte patches, ignoring the selected-slot bits. */
export function s4Diff(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  return diffOffsets(a, b).filter((i) => !(i in SELECTED) || ((a[i] ^ b[i]) & ~SELECTED[i]) !== 0)
}

export const s4Approvals = (p: S4Plan) => ({
  t1: { label: 'T1: send C6 (6-slot chain) to the edit buffer of patch 24; ORIG only if it does not load', writes: [sendPatch(p.c6), sendPatch(p.orig)] } satisfies WriteApproval,
  t2: {
    label: 'T2: 12 Parameter Edits (0x31), knob 1 of slots 1-6 up one and back',
    writes: p.edits.flatMap((e) => [e.up, e.back]),
  } satisfies WriteApproval,
  t2Rescue: { label: 'T2 stopped: send ORIG to the edit buffer of patch 24', writes: [sendPatch(p.orig)] } satisfies WriteApproval,
  t3: { label: 'T3: send ORIG to the edit buffer of patch 24, then leave and come back', writes: [sendPatch(p.orig)] } satisfies WriteApproval,
  t4: { label: 'T4: send ORIG to the edit buffer of patch 24 after the knob test', writes: [sendPatch(p.orig)] } satisfies WriteApproval,
})

interface Timing {
  settleMs: number
  pollMs: number
  maxWaitMs: number
  editWaitMs: number
}
const TIMING: Timing = { settleMs: 1000, pollMs: 500, maxWaitMs: 10000, editWaitMs: 300 }

async function withIo<T>(ctx: S3Context, approval: WriteApproval | null, fn: (s: MidiSession, pending: () => number) => Promise<T>): Promise<T> {
  const io = approval ? withApprovedWrites(ctx.transport, approval) : readOnly(ctx.transport)
  const s = new MidiSession(io, ctx.log, ctx.t0, ctx.opts)
  try {
    return await fn(s, () => ('pending' in io ? (io as { pending(): number }).pending() : 0))
  } finally {
    s.close()
  }
}

const readBuffer = async (s: MidiSession) => Array.from(await s.request(requestPatch(), isPatchDataOS50G, 'edit buffer'))
const currentProgram = async (s: MidiSession) =>
  parseProgramChange(await s.request(requestCurrentProgram(), (r) => parseProgramChange(r) !== null, 'active patch'))!

/** Polls 0x29 until the buffer equals `want` (selected-slot bits ignored). */
async function waitFor(s: MidiSession, want: number[], t: Timing) {
  let buf: number[] = []
  let waited = 0
  for (;;) {
    await s.sleep(t.pollMs)
    waited += t.pollMs
    buf = await readBuffer(s)
    if (s4Diff(buf, want).length === 0) return { ok: true, buffer: buf, waitedMs: waited }
    if (waited >= t.maxWaitMs) return { ok: false, buffer: buf, waitedMs: waited }
  }
}

export interface S4T0 {
  active: number
  ok: boolean
  diff: number[]
}

/** T0 (read only, Program Change with notice): 0x50, active patch, C0 24, wait, 0x29 = ORIG. */
export function s4T0(ctx: S3Context, p: S4Plan, t: Timing = TIMING): Promise<S4T0> {
  return withIo(ctx, null, async (s) => {
    await s.send(parameterEditEnable())
    const active = await currentProgram(s)
    await s.send(programChange(S4_SLOT))
    await s.sleep(t.settleMs)
    const buf = await readBuffer(s)
    // The selected slot (bytes 125/129/130) changes when the user navigates the patch on the pedal: not a difference.
    const diff = s4Diff(buf, p.orig)
    return { active, ok: diff.length === 0, diff }
  })
}

export interface S4Load {
  ok: boolean
  waitedMs: number
  diff: number[]
  /** T1 failed and ORIG went back; whether that was confirmed. */
  restored?: boolean
}

/** Must still be on patch 24 before writing (the user may have moved the pedal). */
async function assertOnSlot(s: MidiSession) {
  const now = await currentProgram(s)
  if (now !== S4_SLOT) throw new S3Error(`The pedal is on patch ${now + 1}, not 24: nothing was sent.`)
}

/** T1: 0x28 C6, wait until loaded. If it never matches: 0x28 ORIG and wait for it. */
export function s4T1(ctx: S3Context, p: S4Plan, t: Timing = TIMING): Promise<S4Load> {
  return withIo(ctx, s4Approvals(p).t1, async (s) => {
    await assertOnSlot(s)
    await s.send(sendPatch(p.c6))
    const r = await waitFor(s, p.c6, t)
    if (r.ok) return { ok: true, waitedMs: r.waitedMs, diff: [] }
    await s.send(sendPatch(p.orig))
    const back = await waitFor(s, p.orig, t)
    return { ok: false, waitedMs: r.waitedMs, diff: s4Diff(r.buffer, p.c6), restored: back.ok }
  })
}

export interface S4EditResult {
  slot: number
  effect: string
  /** 'works' = only that knob changed; 'no-change' = buffer as before; 'other' = something else changed (test stopped). */
  up: 'works' | 'no-change' | 'other'
  upDiff: number[]
  backOk: boolean
}
export interface S4T2 {
  results: S4EditResult[]
  stopped: boolean
  restored?: boolean
  /** Messages the pedal sent on its own during T2 (anything but replies to 0x29). */
  unsolicited: string[]
}

/** T2: for each slot, 0x31 up → read → 0x31 back → read. Stops (and sends ORIG) if anything else changes. */
export async function s4T2(ctx: S3Context, p: S4Plan, t: Timing = TIMING): Promise<S4T2> {
  const r = await withIo(ctx, s4Approvals(p).t2, async (s): Promise<S4T2> => {
    await assertOnSlot(s)
    const from = ctx.log.length
    const results: S4EditResult[] = []
    let stopped = false
    for (const e of p.edits) {
      await s.send(e.up)
      await s.sleep(t.editWaitMs)
      const afterUp = await readBuffer(s)
      const upDiff = s4Diff(afterUp, p.c6)
      const up = upDiff.length === 0 ? 'no-change' : s4Diff(afterUp, e.expectUp).length === 0 ? 'works' : 'other'
      await s.send(e.back)
      await s.sleep(t.editWaitMs)
      const afterBack = await readBuffer(s)
      const backOk = s4Diff(afterBack, p.c6).length === 0
      results.push({ slot: e.slot, effect: e.effect, up, upDiff, backOk })
      if (up === 'other' || !backOk) {
        stopped = true
        break
      }
    }
    const unsolicited = ctx.log
      .slice(from)
      .filter((l) => l.dir === 'in' && !isPatchDataOS50G(l.bytes))
      .map((l) => toHex(l.bytes))
    return { results, stopped, unsolicited }
  })
  if (!r.stopped) return r
  // Something else changed: put ORIG back (separate approval; the remaining edits are never sent).
  const restored = await withIo(ctx, s4Approvals(p).t2Rescue, async (s) => {
    await s.send(sendPatch(p.orig))
    return (await waitFor(s, p.orig, t)).ok
  })
  return { ...r, restored }
}

export interface S4T3 {
  loaded: S4Load
  /** Patch 24 after leaving and coming back, against ORIG (selected-slot bits ignored). */
  diff: number[]
  rawDiff: number[]
}

/** T3: 0x28 ORIG, wait; C0 25, wait; C0 24, wait; 0x29 must be ORIG. */
export function s4T3(ctx: S3Context, p: S4Plan, t: Timing = TIMING): Promise<S4T3> {
  return withIo(ctx, s4Approvals(p).t3, async (s) => {
    await assertOnSlot(s)
    await s.send(sendPatch(p.orig))
    const r = await waitFor(s, p.orig, t)
    const loaded = { ok: r.ok, waitedMs: r.waitedMs, diff: r.ok ? [] : s4Diff(r.buffer, p.orig) }
    await s.send(programChange(S4_SLOT + 1))
    await s.sleep(t.settleMs)
    await s.send(programChange(S4_SLOT))
    await s.sleep(t.settleMs)
    const buf = await readBuffer(s)
    return { loaded, diff: s4Diff(buf, p.orig), rawDiff: diffOffsets(buf, p.orig) }
  })
}

export interface S4T4Listen {
  messages: string[]
}

/** T4a (read only): listen while the user turns a knob on the pedal. */
export function s4T4Listen(ctx: S3Context, ms = 15000): Promise<S4T4Listen> {
  return withIo(ctx, null, async (s) => {
    const got: string[] = []
    const off = ctx.transport.onMessage((m: MidiMessage) => got.push(toHex(m)))
    try {
      await s.sleep(ms)
    } finally {
      off()
    }
    return { messages: got }
  })
}

/** T4b: 0x28 ORIG and wait (the knob may not be back exactly). */
export function s4T4Restore(ctx: S3Context, p: S4Plan, t: Timing = TIMING): Promise<S4Load> {
  return withIo(ctx, s4Approvals(p).t4, async (s) => {
    await assertOnSlot(s)
    await s.send(sendPatch(p.orig))
    const r = await waitFor(s, p.orig, t)
    return { ok: r.ok, waitedMs: r.waitedMs, diff: r.ok ? [] : s4Diff(r.buffer, p.orig) }
  })
}
