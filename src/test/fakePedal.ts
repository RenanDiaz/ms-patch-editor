import cap from '../protocol/__fixtures__/ms60b-bank-2026-11-10-fw2.10.json'
import os50g from '../protocol/__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import { decodePatch60B, encodePatch60B } from '../protocol/patch60b'
import { decodePatchOS50G, encodePatchOS50G } from '../protocol/patchOS50G'
import type { MidiMessage, MidiTransport } from '../transport/MidiTransport'

const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))

/**
 * Simulated MS-60B for tests, starting from the real capture bytes (fw 2.10).
 * Follows what was measured on the pedal (docs/protocol.md §9.2-9.3):
 * - 0x28 and 0x31 change the edit buffer of the active patch;
 * - the buffer is kept in the slot when leaving the patch (Program Change);
 * - 0x31 only works on effects 1-3;
 * - Store 0x32 keeps the buffer in slot pp and answers F0 52 00 5F 00 00 F7.
 * `pedalSends` helpers simulate what the user does on the pedal. A model, not the pedal.
 * With `firmware: 'os50g'` it starts from the real 3.10 capture (146-byte patches) and
 * models reads, 0x28/0x31 as buffer changes and 0x32 as memory changes. Its options:
 * `loadPolls` = how many 0x29 requests after a 0x28 still answer the old buffer (the OS
 * loads effects from flash, ms-tests LOG 3.2a); `rewrite` = what the pedal makes of a
 * received patch (e.g. it corrects a CAB byte, LOG 3.2e); `paramEditSlots` = on how many
 * slots 0x31 changes the buffer (3 on the real 3.10, measured with S4; the default);
 * `patches` = replace some slots of the starting bank.
 */
export function fakePedal(
  opts: {
    current?: number
    firmware?: 'ms60b' | 'os50g'
    loadPolls?: number
    rewrite?: (b: number[]) => number[]
    paramEditSlots?: number
    patches?: Record<number, number[]>
  } = {},
) {
  const custom = opts.firmware === 'os50g'
  const identity = custom ? bytes(os50g.identityHex) : bytes(cap.log.find((l) => l.dir === 'in' && l.hex.startsWith('f0 7e'))!.hex)
  const memory = (custom ? os50g.patches : cap.patches).map(bytes)
  Object.entries(opts.patches ?? {}).forEach(([k, v]) => (memory[Number(k)] = v.slice()))
  let program = opts.current ?? (custom ? os50g.originalProgram : cap.originalProgram)
  let buffer = memory[program].slice()
  let loading: { left: number; old: number[] } | null = null
  const sent: number[][] = []
  const listeners = new Set<(m: MidiMessage) => void>()
  const deliver = (b: number[]) => listeners.forEach((l) => l(Uint8Array.from(b)))
  const reply = (b: number[]) => queueMicrotask(() => deliver(b))
  const leaveTo = (slot: number) => {
    memory[program] = buffer.slice()
    program = slot
    buffer = memory[program].slice()
  }
  const transport: MidiTransport = {
    send(m) {
      const b = Array.from(m)
      sent.push(b)
      const hex = b.map((v) => v.toString(16).padStart(2, '0')).join('')
      if (hex === 'f07e000601f7') reply(identity)
      else if (hex === 'f052005f33f7') {
        reply([0xb0, 0, 0])
        reply([0xb0, 0x20, 0])
        reply([0xc0, program])
      } else if (b[0] === 0xc0) leaveTo(b[1])
      else if (hex === 'f052005f29f7') {
        if (loading && loading.left-- > 0) reply(loading.old.slice())
        else reply(buffer.slice())
      } else if (b[4] === 0x28) {
        loading = opts.loadPolls ? { left: opts.loadPolls, old: buffer.slice() } : null
        buffer = opts.rewrite ? opts.rewrite(b.slice()) : b
      }
      else if (b[4] === 0x31 && b[5] < 3 && b[6] >= 2 && !custom) {
        const d = decodePatch60B(buffer)
        const effects = d.effects.slice(0, d.maxFx).map((e, i) =>
          i === b[5] ? { ...e, params: e.params.map((v, j) => (j === b[6] - 2 ? b[7] + (b[8] << 7) : v)) } : e,
        )
        buffer = Array.from(encodePatch60B(buffer, { name: d.name, effects }))
      } else if (b[4] === 0x31 && custom && b[5] < (opts.paramEditSlots ?? 3) && b[6] >= 2) {
        const d = decodePatchOS50G(buffer)
        const effects = d.effects.map((e, i) => (i === b[5] ? { ...e, params: e.params.map((v, j) => (j === b[6] - 2 ? b[7] + (b[8] << 7) : v)) } : e))
        buffer = Array.from(encodePatchOS50G(buffer, effects, d.name))
      } else if (b[4] === 0x32) {
        memory[b[8]] = buffer.slice()
        reply([0xf0, 0x52, 0x00, 0x5f, 0x00, 0x00, 0xf7])
      }
    },
    onMessage(l) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    close() {},
  }
  return {
    transport,
    sent,
    memory,
    get program() {
      return program
    },
    get buffer() {
      return buffer
    },
    /**
     * The user changes patch on the pedal (the edited buffer is kept, as on the
     * real pedal). The pedal does not announce it: the app sees it by polling 0x33.
     */
    selectOnPedal(slot: number) {
      leaveTo(slot)
    },
    /** The user turns a knob on the pedal: the buffer changes and the pedal emits 0x31. */
    turnKnob(effect: number, param: number, value: number, newBytes?: number[]) {
      if (newBytes) buffer = newBytes
      deliver([0xf0, 0x52, 0x00, 0x5f, 0x31, effect, param, value & 0x7f, value >> 7, 0xf7])
    },
    /** A change on the pedal that it does not announce (e.g. effect 4 on/off): only the buffer changes. */
    silentEdit(newBytes: number[]) {
      buffer = newBytes
    },
    /** Power cycle: the unsaved buffer is lost. */
    powerCycle() {
      buffer = memory[program].slice()
    },
  }
}
