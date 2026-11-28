import type { CompareScope } from '../model/compare'

/**
 * Compare settings (spec §12, P5), remembered between sessions for this
 * browser, the same for every patch. A per-viewer convenience: the editor
 * works without it (private window, blocked storage).
 */
export type CompareMode = 'toggle' | 'hold' | 'auto'

export interface ComparePrefs {
  mode: CompareMode
  /** Auto mode: seconds on each side (the same for saved and for your changes), 1..10. */
  seconds: number
  scope: CompareScope
}

export const COMPARE_SECONDS_MIN = 1
export const COMPARE_SECONDS_MAX = 10
export const DEFAULT_COMPARE_PREFS: ComparePrefs = { mode: 'toggle', seconds: 3, scope: 'patch' }

const KEY = 'ms60b.compare'

export function readComparePrefs(): ComparePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ComparePrefs> | null
    if (!v || typeof v !== 'object') return DEFAULT_COMPARE_PREFS
    const d = DEFAULT_COMPARE_PREFS
    const seconds = Number.isInteger(v.seconds) && v.seconds! >= COMPARE_SECONDS_MIN && v.seconds! <= COMPARE_SECONDS_MAX ? v.seconds! : d.seconds
    return {
      mode: v.mode === 'toggle' || v.mode === 'hold' || v.mode === 'auto' ? v.mode : d.mode,
      seconds,
      scope: v.scope === 'patch' || v.scope === 'block' ? v.scope : d.scope,
    }
  } catch {
    return DEFAULT_COMPARE_PREFS
  }
}

export function writeComparePrefs(p: ComparePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    // Not remembered; nothing else depends on it.
  }
}
