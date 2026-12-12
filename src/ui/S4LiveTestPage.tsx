import { useEffect, useMemo, useRef, useState } from 'react'
import { decodePatchOS50G } from '../protocol/patchOS50G'
import { selectProgram, type S3Context, type SessionOptions } from '../protocol/s3'
import {
  s4Approvals,
  s4Diff,
  s4Plan,
  s4T0,
  s4T1,
  s4T2,
  s4T3,
  s4T4Listen,
  s4T4Restore,
  S4_C6_NAME,
  S4_SLOT,
} from '../protocol/s4LiveTest'
import { scanBank, type BankCapture, type LogEntry } from '../protocol/scanBank'
import type { MidiTransport } from '../transport/MidiTransport'
import type { WriteApproval } from '../transport/approvedWrites'
import { toHex } from '../transport/readOnlyGuard'
import { connectWebMidi } from '../transport/webMidi'
import './S1ReadPage.css'

type Step = 't1' | 't2' | 't3' | 't4'
interface Result {
  step: string
  ok: boolean
  text: string
}

const PATCH = S4_SLOT + 1

/**
 * S4: live-listening test on the custom MS-50G OS (docs/plan-escucha-en-vivo-os50g.md).
 * Each write step shows its exact bytes and needs a confirmation; the transport lets
 * only those bytes through, once. No Store (0x32) is ever sent from this page.
 */
export function S4LiveTestPage({ connect = connectWebMidi, sessionOptions }: { connect?: typeof connectWebMidi; sessionOptions?: SessionOptions }) {
  const plan = useMemo(() => s4Plan(), [])
  const approvals = useMemo(() => s4Approvals(plan), [plan])
  const [ports, setPorts] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [backup, setBackup] = useState<BankCapture | null>(null)
  const [downloaded, setDownloaded] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const [done, setDone] = useState<Partial<Record<'t0' | Step, boolean>>>({})
  const [pending, setPending] = useState<{ step: Step; approval: WriteApproval } | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [knobMsgs, setKnobMsgs] = useState<string[] | null>(null)
  const transportRef = useRef<MidiTransport | null>(null)
  const logRef = useRef<LogEntry[]>([])
  const t0 = useRef(0)
  const [logView, setLogView] = useState<LogEntry[]>([])

  const ctx = (): S3Context => ({ transport: transportRef.current!, log: logRef.current, t0: t0.current, opts: sessionOptions })
  const add = (r: Result) => setResults((rs) => [...rs, r])

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
      setLogView(logRef.current.slice())
    }
  }

  const doConnect = () =>
    run('Connecting…', async () => {
      transportRef.current?.close()
      t0.current = performance.now()
      const c = await connect()
      transportRef.current = c.transport
      setPorts(`${c.inputName} / ${c.outputName}`)
    })

  const doBackup = () =>
    run('Backing up 50 patches (read only)…', async () => {
      const cap = await scanBank(transportRef.current!, sessionOptions)
      cap.log.forEach((l) => logRef.current.push(l))
      if (cap.variant !== 'os50g') throw new Error(`This test is for the custom MS-50G OS (firmware 3.x); the pedal has ${cap.identity.version}. Nothing was sent.`)
      const diff = s4Diff(cap.patches[S4_SLOT], plan.orig)
      if (diff.length) throw new Error(`Patch ${PATCH} is not the one in the plan (bytes ${diff.join(', ')} differ). Nothing will be written; the plan needs new bytes.`)
      setBackup(cap)
      setDownloaded(false)
    })

  const download = (name: string, body: unknown) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }))
    a.download = name
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')
  const logJson = () => logRef.current.map((l) => ({ t: Math.round(l.t), dir: l.dir, hex: toHex(l.bytes) }))

  const downloadBackup = () => {
    if (!backup) return
    download(`os50g-backup-before-s4-${stamp()}.json`, {
      format: 'ms60b-capture/1',
      note: 'Read-only backup taken before the S4 live-listening test (custom MS-50G OS).',
      capturedAt: new Date().toISOString(),
      identity: backup.identity,
      originalProgram: backup.originalProgram,
      patches: backup.patches.map((p) => toHex(p)),
    })
    setDownloaded(true)
  }

  const doT0 = () =>
    run(`T0: reading patch ${PATCH}…`, async () => {
      const r = await s4T0(ctx(), plan)
      setActive(r.active)
      setDone((d) => ({ ...d, t0: r.ok }))
      add({ step: 'T0', ok: r.ok, text: r.ok ? `Patch ${PATCH} = ORIG. Active patch before the test: ${r.active + 1}.` : `Patch ${PATCH} differs from ORIG at bytes ${r.diff.join(', ')}. Stop.` })
    })

  const confirm = () => {
    const p = pending
    setPending(null)
    if (!p) return
    void run(p.approval.label + '…', async () => {
      if (p.step === 't1') {
        const r = await s4T1(ctx(), plan)
        setDone((d) => ({ ...d, t1: r.ok }))
        add({
          step: 'T1',
          ok: r.ok,
          text: r.ok
            ? `C6 loaded in ${r.waitedMs} ms.`
            : `C6 did not load (bytes ${r.diff.join(', ')}). ORIG sent back: ${r.restored ? 'confirmed' : 'NOT confirmed, check the pedal'}.`,
        })
      } else if (p.step === 't2') {
        const r = await s4T2(ctx(), plan)
        setDone((d) => ({ ...d, t2: !r.stopped }))
        const per = r.results.map(
          (x) => `slot ${x.slot + 1} ${x.effect}: ${x.up === 'works' ? 'works' : x.up === 'no-change' ? 'no change' : `OTHER CHANGE (bytes ${x.upDiff.join(', ')})`}${x.backOk ? '' : ', did not go back'}`,
        )
        add({
          step: 'T2',
          ok: !r.stopped,
          text:
            per.join('; ') +
            (r.stopped ? `. Stopped; ORIG sent back: ${r.restored ? 'confirmed' : 'NOT confirmed, check the pedal'}.` : '.') +
            (r.unsolicited.length ? ` The pedal also sent: ${r.unsolicited.join(' | ')}` : ' The pedal sent nothing on its own.'),
        })
      } else if (p.step === 't3') {
        const r = await s4T3(ctx(), plan)
        const ok = r.loaded.ok && r.diff.length === 0
        setDone((d) => ({ ...d, t3: ok }))
        add({
          step: 'T3',
          ok,
          text:
            `ORIG ${r.loaded.ok ? `loaded in ${r.loaded.waitedMs} ms` : `did not load (bytes ${r.loaded.diff.join(', ')})`}. ` +
            (r.diff.length === 0
              ? `After leaving and coming back, patch ${PATCH} = ORIG${r.rawDiff.length ? ` (only the selected slot changed: bytes ${r.rawDiff.join(', ')})` : ''}.`
              : `After leaving and coming back, patch ${PATCH} DIFFERS from ORIG at bytes ${r.diff.join(', ')}: it needs a restore with Store (ask in the chat).`),
        })
      } else {
        const r = await s4T4Restore(ctx(), plan)
        setDone((d) => ({ ...d, t4: r.ok }))
        add({ step: 'T4', ok: r.ok, text: r.ok ? `ORIG back in the buffer (${r.waitedMs} ms).` : `ORIG did not load (bytes ${r.diff.join(', ')}).` })
      }
    })
  }

  const listen = () =>
    run('T4: listening 15 s — turn a RackComp knob on the pedal, then put it back…', async () => {
      const r = await s4T4Listen(ctx())
      setKnobMsgs(r.messages)
      add({ step: 'T4 (listen)', ok: true, text: r.messages.length ? `The pedal sent: ${r.messages.join(' | ')}` : 'The pedal sent nothing.' })
    })

  const finish = () =>
    run('Finishing: back to the active patch and reading the 50 patches again (read only)…', async () => {
      if (active !== null) await selectProgram(ctx(), active)
      const cap = await scanBank(transportRef.current!, sessionOptions)
      const changed = cap.patches.flatMap((p, i) => (s4Diff(p, backup!.patches[i]).length ? [i + 1] : []))
      add({ step: 'End', ok: changed.length === 0, text: changed.length ? `Patches that changed: ${changed.join(', ')}.` : 'The 50 patches are as in the backup (selected-slot bits ignored).' })
    })

  const ask = (step: Step) => setPending({ step, approval: approvals[step] })
  const ready = !!ports && !!backup && downloaded && !busy
  const name = (b: number[]) => decodePatchOS50G(b).name

  return (
    <main className="s1">
      <header>
        <h1>MS-60B (custom MS-50G OS) · S4 live-listening test</h1>
        <p className="muted">
          Plan: docs/plan-escucha-en-vivo-os50g.md. Uses patch {PATCH} “{name(plan.orig)}”. Every write goes to the edit buffer only:
          this page never sends Store (0x32). Before starting: close the editor and make sure the ms-tests session is not using the pedal.
        </p>
      </header>

      <section className="bar">
        <button onClick={doConnect} disabled={!!busy}>1. Connect</button>
        <button onClick={doBackup} disabled={!ports || !!busy}>2. Back up 50 patches</button>
        <button onClick={downloadBackup} disabled={!backup}>3. Download backup</button>
        <span className="status" role="status">
          {busy ?? (ports ? `Connected: ${ports}` : 'Not connected')}
          {error && <span className="bad"> · {error}</span>}
        </span>
      </section>

      {backup && (
        <section className="s3-step">
          <p className="muted">
            Firmware {backup.identity.version} · patch {PATCH} matches the plan
            {!downloaded && <strong className="bad"> · download the backup to enable the test</strong>}
          </p>
          <div className="bar">
            <button onClick={doT0} disabled={!ready}>T0. Read patch {PATCH} (read only)</button>
            <button onClick={() => ask('t1')} disabled={!ready || !done.t0}>T1. Load “{S4_C6_NAME}” (6 slots)…</button>
            <button onClick={() => ask('t2')} disabled={!ready || !done.t1}>T2. 0x31 on slots 1–6…</button>
            <button onClick={() => ask('t3')} disabled={!ready || !done.t0}>T3. ORIG back, leave and return…</button>
          </div>
          <div className="bar">
            <button onClick={listen} disabled={!ready || !done.t3}>T4a. Listen 15 s (read only)</button>
            <button onClick={() => ask('t4')} disabled={!ready || knobMsgs === null}>T4b. ORIG back…</button>
            <button onClick={finish} disabled={!ready || active === null}>End: back to patch {active === null ? '?' : active + 1} and compare the bank</button>
            <button onClick={() => download(`os50g-s4-log-${stamp()}.json`, { format: 'ms60b-s4-log/1', results, log: logJson() })}>Download log</button>
          </div>
          {results.length > 0 && (
            <ol className="s3-results">
              {results.map((r, i) => (
                <li key={i} className={r.ok ? 'ok' : 'bad'}>
                  <strong>{r.step}</strong>: {r.text}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {pending && <ConfirmWrite approval={pending.approval} onYes={confirm} onNo={() => setPending(null)} />}

      <details>
        <summary>Log ({logView.length} messages)</summary>
        <pre>{logView.slice(-80).map((l) => `${Math.round(l.t)} ${l.dir} ${toHex(l.bytes)}`).join('\n')}</pre>
      </details>
    </main>
  )
}

function ConfirmWrite({ approval, onYes, onNo }: { approval: WriteApproval; onYes: () => void; onNo: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal?.()
  }, [])
  return (
    <dialog ref={ref} className="s3-confirm" onCancel={onNo} aria-labelledby="s4-confirm-title">
      <h2 id="s4-confirm-title">{approval.label}</h2>
      <p>These exact write messages may be sent, in this order (plus Program Change and reads). No Store:</p>
      <pre>{approval.writes.map((w) => toHex(w)).join('\n\n')}</pre>
      <div className="bar">
        <button onClick={onYes}>Yes, send</button>
        <button onClick={onNo}>Cancel</button>
      </div>
    </dialog>
  )
}
