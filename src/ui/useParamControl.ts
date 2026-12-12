import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { ParamDef } from '../protocol/effectTypes'
import { clamp, coarseStep, paramScale } from './paramControl'

/**
 * Editing gestures shared by the knob and the fader (plugin conventions):
 * vertical drag (Shift = fine, 1 step per 8 px), wheel (Shift = fine),
 * arrows ±1, PageUp/PageDown coarse, Home/End; Alt/Option+click or
 * Delete/Backspace = default value.
 *
 * `dragPx`: pixels of drag that cover the full range (a fader passes the
 * height of its track, so the thumb follows the pointer).
 */
export function useParamControl(def: ParamDef, raw: number, firmware: number, onChange: (raw: number) => void, dragPx: () => number = () => 200) {
  const scale = paramScale(def, firmware)
  const pos = scale.toPos(raw)
  const last = scale.steps - 1
  const drag = useRef<{ y: number; pos: number } | null>(null)

  const setPos = (p: number) => {
    const next = scale.toRaw(clamp(p, 0, last))
    if (next !== raw) onChange(next)
  }
  const toDefault = () => setPos(scale.toPos(def.def))

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.altKey) {
      toDefault()
      return
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { y: e.clientY, pos }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const dy = drag.current.y - e.clientY
    const delta = e.shiftKey ? dy / 8 : (dy / Math.max(dragPx(), 1)) * Math.max(last, 1)
    setPos(drag.current.pos + delta)
  }
  const onPointerUp = () => (drag.current = null)

  // Native non-passive listener so the wheel edits the value without scrolling the page.
  const ref = useRef<HTMLDivElement>(null)
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {})
  useEffect(() => {
    wheelRef.current = (e: WheelEvent) => {
      e.preventDefault()
      const dir = e.deltaY < 0 ? 1 : -1
      setPos(pos + dir * (e.shiftKey ? 1 : coarseStep(scale.steps)))
    }
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const h = (e: WheelEvent) => wheelRef.current(e)
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = {
      ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1,
      PageUp: coarseStep(scale.steps), PageDown: -coarseStep(scale.steps),
    }
    if (e.key in step) setPos(pos + step[e.key])
    else if (e.key === 'Home') setPos(0)
    else if (e.key === 'End') setPos(last)
    else if (e.key === 'Delete' || e.key === 'Backspace') toDefault()
    else if (/^[0-9.,-]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typing a number on a focused control types it into its value field, instead of
      // reaching the editor's shortcuts (1-6 = block; Nancho Bass report, third test).
      const field = e.currentTarget.closest('.param')?.querySelector<HTMLInputElement>('input.param-input')
      if (!field) return
      e.stopPropagation()
      field.focus() // the field selects its value, so the key replaces it
      return
    }
    else return
    e.preventDefault()
  }

  return {
    scale, pos, last, setPos, toDefault,
    /** Spread on the element with role="slider". */
    // No double-click to default: a double-click meant for the value just below landed on the control and
    // reset it, live on the pedal (Nancho Bass reports 1 and 3). Alt+click and Delete still reset.
    slider: { ref, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown },
  }
}
