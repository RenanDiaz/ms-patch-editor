import { useId, useState, type CSSProperties } from 'react'
import { getEffect } from '../model/catalog'
import { effectName } from '../model/changes'
import type { Block, Patch } from '../model/patch'
import { comparePatches, comparisonSummary } from '../model/patchCompare'
import { categoryVar } from './categoryColor'
import { pad2 } from './changeText'
import { Modal } from './editorParts'
import { paramScale } from './paramControl'

interface Props {
  /** The open patch. */
  from: number
  /** Each slot's working copy, so what is on screen is what gets compared. */
  patches: readonly Patch[]
  /** Slots with unsaved changes. */
  dirty: readonly boolean[]
  firmware: number
  /** Puts patch `to` in "Compare with", to hear it against the open patch (P6). */
  onListen: (to: number) => void
  onClose: () => void
}

const onOff = (b: Block) => (b.on ? 'On' : 'Bypass')

/** Every value of a block, for a position where the two patches hold different effects. */
function BlockValues({ block, firmware }: { block: Block | null; firmware: number }) {
  if (!block) return <span className="muted">empty</span>
  const defs = getEffect(block.effectId)?.params ?? []
  return (
    <span className="pc-values">
      {onOff(block)}
      {defs.map((d, j) => (
        <span key={j}>
          {' · '}
          {d.name} {paramScale(d, firmware).label(block.params[j])}
        </span>
      ))}
    </span>
  )
}

/**
 * Two patches side by side, the differences marked (Nancho Bass report, section 4:
 * an A/B pair like 33 and 34, to check that only the drive changes). Read only:
 * nothing is sent to the pedal.
 */
export function PatchCompareDialog({ from, patches, dirty, firmware, onListen, onClose }: Props) {
  const [to, setTo] = useState(() => (from + 1) % patches.length)
  const [onlyDiff, setOnlyDiff] = useState(false)
  const selectId = useId()
  const a = patches[from]
  const b = patches[to]
  const cmp = comparePatches(a, b)
  const head = (i: number) => `${pad2(i + 1)} ${patches[i].name}`
  const rows = onlyDiff ? cmp.blocks.filter((r) => r.differences > 0) : cmp.blocks

  return (
    <Modal className="compare-dialog" labelledBy="pc-title" onCancel={onClose}>
      <h2 id="pc-title">Compare {head(from)} with…</h2>
      <div className="pc-controls">
        <label htmlFor={selectId}>Other patch</label>
        <select id={selectId} value={to} onChange={(e) => setTo(Number(e.target.value))} data-autofocus>
          {patches.map((p, i) =>
            i === from ? null : (
              <option key={i} value={i}>
                {pad2(i + 1)} {p.name}
              </option>
            ),
          )}
        </select>
        <label className="pc-only">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Only differences
        </label>
      </div>
      <p role="status" className={`pc-summary ${cmp.differences === 0 ? 'same' : ''}`}>
        {comparisonSummary(cmp)}
        {cmp.nameDiffers ? '' : ' Same name.'}
      </p>
      {(dirty[from] || dirty[to]) && (
        <p className="muted">
          Includes unsaved changes of {[from, to].filter((i) => dirty[i]).map((i) => pad2(i + 1)).join(' and ')}.
        </p>
      )}
      <div className="pc-scroll">
        <table className="pc-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Block or parameter</span>
              </th>
              <th scope="col">{head(from)}</th>
              <th scope="col">{head(to)}</th>
            </tr>
          </thead>
          {rows.map((r) => {
            const blockDiffers = !r.sameEffect || r.bypassDiffers
            const eff = (x: Block | null) => (x ? effectName(x.effectId) : 'empty')
            const color = { '--c': categoryVar(getEffect((r.a ?? r.b)!.effectId)?.category) } as CSSProperties
            const params = onlyDiff ? r.params.filter((p) => p.differs) : r.params
            return (
              <tbody key={r.position} className="pc-block" style={color}>
                <tr className={`pc-head ${blockDiffers ? 'diff' : ''}`}>
                  <th scope="row">
                    Block {r.position + 1}
                    {blockDiffers && <span className="pc-mark" aria-label="differs" title="Differs">≠</span>}
                  </th>
                  {r.sameEffect ? (
                    <>
                      <td>
                        <b>{eff(r.a)}</b> · {onOff(r.a!)}
                      </td>
                      <td>
                        <b>{eff(r.b)}</b> · {onOff(r.b!)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td>
                        <b>{eff(r.a)}</b>
                      </td>
                      <td>
                        <b>{eff(r.b)}</b>
                      </td>
                    </>
                  )}
                </tr>
                {r.sameEffect ? (
                  params.map((p) => {
                    const label = paramScale(getEffect(r.a!.effectId)!.params[p.index], firmware).label
                    return (
                      <tr key={p.index} className={p.differs ? 'diff' : ''}>
                        <th scope="row">
                          {p.name}
                          {p.differs && <span className="pc-mark" aria-label="differs" title="Differs">≠</span>}
                        </th>
                        <td>{label(p.a)}</td>
                        <td>{label(p.b)}</td>
                      </tr>
                    )
                  })
                ) : (
                  <tr className="diff">
                    <th scope="row">Settings</th>
                    <td>
                      <BlockValues block={r.a} firmware={firmware} />
                    </td>
                    <td>
                      <BlockValues block={r.b} firmware={firmware} />
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>
      </div>
      <p className="muted">
        This view sends nothing to the pedal. Blocks are compared by position in the chain. To hear the difference, use{' '}
        <strong>Compare with {pad2(to + 1)}</strong>: the Compare button then switches between the two (Toggle, Hold or Auto).
      </p>
      <div className="row">
        <button onClick={() => onListen(to)} disabled={cmp.differences === 0}>
          Compare with {pad2(to + 1)}
        </button>
        <button className="primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}
