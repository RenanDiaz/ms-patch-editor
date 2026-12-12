import { useRef, type CSSProperties } from 'react'
import { paramKind } from './paramControl'
import { zeroRaw } from './paramDisplay'
import { ParamKnob, ParamName, ParamValue, ParamWas, type ParamProps } from './ParamKnob'
import { useParamControl } from './useParamControl'

/**
 * Vertical fader for a numeric parameter (spec §12, P4): same props, scale and
 * gestures as `ParamKnob` (drag follows the thumb; Shift = fine; wheel, arrows,
 * Page Up/Down, Home/End; double-click, Alt+click or Delete = default; click
 * the value to type it). A parameter that goes below and above zero fills from
 * its 0 line; the pedal's value, when different, is a tick beside the track.
 * Switches and lists are not faders: they fall back to `ParamKnob`.
 */
export function ParamFader(props: ParamProps) {
  if (paramKind(props.def, props.firmware) !== 'number') return <ParamKnob {...props} />
  return <Fader {...props} />
}

function Fader({ def, raw, firmware, device, help, onChange }: ParamProps) {
  const track = useRef<HTMLDivElement>(null)
  const { scale, pos, last, slider } = useParamControl(def, raw, firmware, onChange, () => track.current?.clientHeight || 120)
  const changed = device !== undefined && device !== raw
  const label = scale.label(raw)
  const pedalText = changed ? scale.label(device) : null

  const pct = (p: number) => (last > 0 ? (p / last) * 100 : 0)
  const at = pct(pos)
  const zero = zeroRaw(def)
  const from = zero === null ? 0 : pct(scale.toPos(zero))
  const style = {
    '--at': `${at}%`,
    '--lo': `${Math.min(at, from)}%`,
    '--len': `${Math.abs(at - from)}%`,
    '--zero': `${from}%`,
    '--dev': changed ? `${pct(scale.toPos(device))}%` : undefined,
  } as CSSProperties

  return (
    <div className={`param fader ${changed ? 'changed' : ''}`}>
      <ParamName name={def.name} help={help} />
      <div
        {...slider}
        className="fader-control"
        role="slider"
        aria-orientation="vertical"
        tabIndex={0}
        aria-label={def.name}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={pos}
        aria-valuetext={changed ? `${label} (on pedal: ${pedalText})` : label}
        title={`Drag or use the wheel (Shift = fine), arrow keys, Page Up/Down, or type a number. Alt+click or Delete = default (${scale.label(def.def)}).`}
        style={style}
      >
        <div className="fader-track" ref={track} aria-hidden="true">
          {zero !== null && <span className="fader-zero" />}
          <span className="fader-fill" />
          {changed && <span className="fader-ghost" />}
          <span className="fader-thumb" />
        </div>
      </div>
      <ParamValue name={def.name} scale={scale} raw={raw} onChange={onChange} />
      <ParamWas text={pedalText} />
      <div className="param-range">
        {scale.label(scale.toRaw(0))} – {scale.label(scale.toRaw(last))}
      </div>
    </div>
  )
}
