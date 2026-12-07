import { describe, expect, it } from 'vitest'
import os50g from '../__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import cap60 from '../__fixtures__/ms60b-bank-2026-11-10-fw2.10.json'
import { fakePedal } from '../../test/fakePedal'
import { BackupFileError, parseBackupJson, toBackupJson } from '../backupFile'
import { isAllowedReadMessage, parseIdentityReply } from '../messages'
import { isPatchData60B } from '../patch60b'
import { PedalSession, UnsupportedFirmwareError } from '../pedalSession'
import { scanBank } from '../scanBank'
import { canWrite, isPatchDataFor, isPatchDataOS50G, requireFactoryFirmware, variantOf } from '../variant'

const fast = { gapMs: 0, timeoutMs: 50, sleep: () => Promise.resolve(), now: () => 0 }
const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16))
const id60 = bytes(cap60.log.find((l) => l.dir === 'in' && l.hex.startsWith('f0 7e'))!.hex)

describe('variantOf (identity reply)', () => {
  it('3.10 from the custom firmware → os50g; 2.10 from the factory → ms60b', () => {
    const custom = parseIdentityReply(bytes(os50g.identityHex))!
    expect(custom.version).toBe('3.10')
    expect(variantOf(custom)).toBe('os50g')
    expect(variantOf(parseIdentityReply(id60)!)).toBe('ms60b')
  })

  it('another device or manufacturer → null', () => {
    expect(variantOf({ manufacturer: 0x52, deviceId: 0x58, firmware: 3.1 })).toBeNull()
    expect(variantOf({ manufacturer: 0x41, deviceId: 0x5f, firmware: 2.1 })).toBeNull()
  })

  it('only the factory firmware is writable', () => {
    expect(canWrite('ms60b')).toBe(true)
    expect(canWrite('os50g')).toBe(false)
    expect(canWrite(null)).toBe(false)
  })
})

describe('patch-data predicates', () => {
  const p146 = bytes(os50g.patches[0])
  const p105 = bytes(cap60.patches[0])
  it('each variant accepts only its own length', () => {
    expect(os50g.patches.every((h) => isPatchDataOS50G(bytes(h)))).toBe(true)
    expect(isPatchDataOS50G(p105)).toBe(false)
    expect(isPatchData60B(p146)).toBe(false)
    expect(isPatchDataFor('os50g')(p146)).toBe(true)
    expect(isPatchDataFor('ms60b')(p146)).toBe(false)
  })
})

describe('scan on the OS50G firmware (simulated, real 3.10 bytes)', () => {
  it('reads the 50 patches of 146 bytes with read messages only', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    const c = await scanBank(pedal.transport, fast)
    expect(c.variant).toBe('os50g')
    expect(c.identity.version).toBe('3.10')
    expect(c.patches.map((p) => p.map((v) => v.toString(16).padStart(2, '0')).join(' '))).toEqual(os50g.patches)
    expect(pedal.program).toBe(os50g.originalProgram)
    pedal.sent.forEach((m) => expect(isAllowedReadMessage(m)).toBe(true))
  })

  it('the factory scan still reports ms60b', async () => {
    expect((await scanBank(fakePedal().transport, fast)).variant).toBe('ms60b')
  })

  it('pages that decode 105-byte patches refuse the capture', async () => {
    const c = await scanBank(fakePedal({ firmware: 'os50g' }).transport, fast)
    expect(() => requireFactoryFirmware(c, 'The S1 read page')).toThrow(UnsupportedFirmwareError)
    expect(() => requireFactoryFirmware(c, 'The S1 read page')).toThrow(/firmware 3\.10/)
  })
})

describe('PedalSession refuses writes on OS50G (nothing reaches the pedal)', () => {
  const p105 = bytes(cap60.patches[0])

  it('Save of a 105-byte patch (what restore sends) throws and sends nothing', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    const s = new PedalSession(pedal.transport, fast)
    await s.scan()
    expect(s.variant).toBe('os50g')
    const before = pedal.memory.map((m) => m.slice())
    pedal.sent.length = 0
    await expect(s.save(44, p105)).rejects.toThrow(UnsupportedFirmwareError)
    expect(pedal.sent).toEqual([])
    expect(pedal.memory).toEqual(before)
  })

  it('live listening throws and sends nothing', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    const s = new PedalSession(pedal.transport, fast)
    await s.scan()
    pedal.sent.length = 0
    await expect(s.sendLive(os50g.originalProgram, [Uint8Array.from(p105)])).rejects.toThrow(UnsupportedFirmwareError)
    expect(pedal.sent).toEqual([])
  })

  it('restore on close does nothing', async () => {
    const pedal = fakePedal({ firmware: 'os50g' })
    const s = new PedalSession(pedal.transport, fast)
    await s.scan()
    pedal.sent.length = 0
    s.emergencyRestore(os50g.originalProgram, p105)
    expect(pedal.sent).toEqual([])
  })

  it('no writes before the pedal has been read', async () => {
    const pedal = fakePedal()
    const s = new PedalSession(pedal.transport, fast)
    await expect(s.save(44, p105)).rejects.toThrow(/not been read/)
    expect(pedal.sent).toEqual([])
  })

  it('readSlot returns 146 bytes', async () => {
    const pedal = fakePedal({ firmware: 'os50g', current: 10 })
    const s = new PedalSession(pedal.transport, fast)
    await s.scan()
    expect(await s.readSlot(43)).toEqual(bytes(os50g.patches[43]))
  })
})

describe('backup files of the OS50G firmware', () => {
  it('can be written but are refused for restore with a clear message', () => {
    const json = toBackupJson({ identity: parseIdentityReply(bytes(os50g.identityHex))!, patches: os50g.patches.map(bytes) }, 'test')
    expect(() => parseBackupJson(json)).toThrow(BackupFileError)
    expect(() => parseBackupJson(json)).toThrow(/MS-50G OS/)
  })
})
