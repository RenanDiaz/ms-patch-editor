import { useRef, useState } from 'react'
import type { ParamDef } from '../protocol/effectTypes'
import { checkTyped, paramKind, type ParamScale } from './paramControl'
import { useParamControl } from './useParamControl'

export interface ParamProps {
  def: ParamDef
  raw: number
  firmware: number
  /** The pedal's value for this parameter; undefined when the block is new (no pedal value to compare). */
  device?: number
  /** What the parameter does (`paramInfo()`, from Zoom's Ver.2 list); shown as a tooltip and read by screen readers. */
  help?: string
  onChange: (raw: number) => void
}

const pt = (a: number, r: number) => [50 + r * Math.sin((a * Math.PI) / 180), 50 - r * Math.cos((a * Math.PI) / 180)]
const arc = (a0: number, a1: number, r: number) => {
  const [x0, y0] = pt(a0, r)
  const [x1, y1] = pt(a1, r)
  return `M${x0} ${y0} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`
}
const angleOf = (frac: number) => -135 + 270 * frac

/**
 * Value control, following common plugin conventions:
 * - knob: vertical drag (Shift = fine), wheel (Shift = fine), arrows ±1,
 *   PageUp/PageDown coarse, Home/End; double-click, Alt/Option+click or
 *   Delete/Backspace = default value;
 * - value: click to type a number (Enter applies, Esc cancels, clamped);
 * - two-state parameters: a switch only; labelled parameters (cabinets,
 *   lists): a drop-down only (one control per value).
 * Changed = different from what the pedal has (`device`), shown as
 * "on pedal: X" and a tick on the arc.
 */
export function ParamKnob({ def, raw, firmware, device, help, onChange }: ParamProps) {
  const { scale, pos, last, setPos, slider } = useParamControl(def, raw, firmware, onChange)
  const kind = paramKind(def, firmware)
  const changed = device !== undefined && device !== raw

  const label = scale.label(raw)
  const pedalText = changed ? scale.label(device) : null
  const was = <ParamWas text={pedalText} />

  if (kind === 'toggle') {
    const on = pos === 1
    return (
      <div className={`param ${changed ? 'changed' : ''}`}>
        <ParamName name={def.name} help={help} />
        <div className="param-control">
          <button
            className={`param-switch ${on ? 'on' : ''}`}
            role="switch"
            aria-checked={on}
            aria-label={`${def.name}: ${label} (click to change)`}
            onClick={() => setPos(on ? 0 : 1)}
          >
            <span className="track" aria-hidden="true">
              <span className="thumb" />
            </span>
            <span className="param-switch-label">{label}</span>
          </button>
        </div>
        {was}
      </div>
    )
  }

  if (kind === 'list') {
    // A value the list does not have (e.g. set on the pedal): shown as is ("? (6)"), never as the first entry.
    const unlisted = scale.toRaw(pos) !== raw
    return (
      <div className={`param ${changed ? 'changed' : ''}`}>
        <ParamName name={def.name} help={help} />
        <div className="param-control">
          <select
            className="param-select"
            aria-label={`${def.name} (list)`}
            value={unlisted ? -1 : pos}
            onChange={(e) => setPos(Number(e.target.value))}
          >
            {unlisted && (
              <option value={-1} disabled>
                {label}
              </option>
            )}
            {Array.from({ length: scale.steps }, (_, p) => (
              <option key={p} value={p}>
                {scale.label(scale.toRaw(p))}
              </option>
            ))}
          </select>
        </div>
        {was}
      </div>
    )
  }

  const frac = last > 0 ? pos / last : 0
  const a = angleOf(frac)
  const [px, py] = pt(a, 24)
  const devFrac = changed && last > 0 ? scale.toPos(device) / last : null
  const ghost = devFrac === null ? null : [pt(angleOf(devFrac), 34), pt(angleOf(devFrac), 48)]
  return (
    <div className={`param ${changed ? 'changed' : ''}`}>
      <ParamName name={def.name} help={help} />
      <div
        {...slider}
        className="knob param-control"
        role="slider"
        tabIndex={0}
        aria-label={def.name}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={pos}
        aria-valuetext={changed ? `${label} (on pedal: ${pedalText})` : label}
        title={`Drag or use the wheel (Shift = fine), arrow keys, Page Up/Down, or type a number. Alt+click or Delete = default (${scale.label(def.def)}).`}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <path d={arc(-135, 135, 41)} className="knob-track" />
          {frac > 0 && <path d={arc(-135, a, 41)} className="knob-arc" />}
          {ghost && <line x1={ghost[0][0]} y1={ghost[0][1]} x2={ghost[1][0]} y2={ghost[1][1]} className="knob-ghost" />}
          <circle cx="50" cy="50" r="30" className="knob-body" />
          <line x1="50" y1="50" x2={px} y2={py} className="knob-pointer" />
        </svg>
      </div>
      <ParamValue name={def.name} scale={scale} raw={raw} onChange={onChange} />
      {was}
      <div className="param-range">
        {scale.label(scale.toRaw(0))} – {scale.label(scale.toRaw(last))}
      </div>
    </div>
  )
}

/** "on pedal: X" under a control whose value differs from the pedal's (keeps its height when empty). */
export function ParamWas({ text }: { text: string | null }) {
  return (
    <div className="param-was">
      {text !== null && (
        <>
          on pedal: <b>{text}</b>
        </>
      )}
    </div>
  )
}

/**
 * The value, always a text field (screen readers and form fillers can type into it; the Nancho Bass
 * report found the slider alone could not be filled). Focus selects it; Enter or leaving the field
 * applies what was typed (clamped), Escape cancels.
 */
export function ParamValue({ name, scale, raw, onChange }: { name: string; scale: ParamScale; raw: number; onChange: (raw: number) => void }) {
  const [typing, setTyping] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const cancel = useRef(false)
  const label = scale.label(raw)
  const text = typing ?? label
  return (
    <>
    <input
      className={`param-value param-input${typing === null ? '' : ' typing'}`}
      aria-label={`${name} (type a value)`}
      title="Click to type a value: Enter applies it, Esc cancels"
      size={Math.max(3, text.length)}
      value={text}
      onFocus={(e) => {
        cancel.current = false
        setNote(null)
        setTyping(label)
        e.target.select()
      }}
      onChange={(e) => setTyping(e.target.value)}
      onBlur={() => {
        if (!cancel.current && typing !== null && typing !== label) {
          const r = checkTyped(scale, name, typing)
          setNote(r.note)
          if (r.raw !== null && r.raw !== raw) onChange(r.raw)
        }
        setTyping(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          cancel.current = true
          e.currentTarget.blur()
        }
      }}
    />
    {note && (
      <div className="param-note" role="status">
        {note}
      </div>
    )}
    </>
  )
}

/** Parameter name; with help text it gets a dotted underline and a tooltip (what it does, and its direction). */
export function ParamName({ name, help }: { name: string; help?: string }) {
  if (!help) return <div className="param-name" title={name}>{name}</div>
  return (
    <div className="param-name has-help" title={`${name}: ${help}`} tabIndex={0} aria-label={`${name}. ${help}`}>
      {name}
    </div>
  )
}
