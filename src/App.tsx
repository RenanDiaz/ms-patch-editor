import { useEffect, useState } from 'react'
import { fakeBank, FAKE_FIRMWARE } from './fixtures/fakeBank'
import { initBank } from './model/bank'
import { patchFromDevice } from './model/fromDevice'
import os50gBank from './protocol/__fixtures__/os50g-bank-2026-12-06-fw3.10.json'
import { EditorPage } from './ui/EditorPage'
import { PedalEditorPage } from './ui/PedalEditorPage'
import { S1ReadPage } from './ui/S1ReadPage'
import { S3WritePage } from './ui/S3WritePage'
import { S4LiveTestPage } from './ui/S4LiveTestPage'

/**
 * Default → editor on the real pedal. #/demo → editor with FAKE data (S2).
 * #/demo-os50g → editor with the real read-only capture of the custom MS-50G OS
 * firmware (3.10, 6 effects); nothing reaches a pedal. #/s1 → S1 read page. #/s3 → S3 controlled write (one slot, confirmed). #/s4 → S4 live-listening test on the custom MS-50G OS (buffer only, confirmed).
 */
export default function App() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const h = () => setHash(window.location.hash)
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])
  if (hash === '#/s1') return <S1ReadPage />
  if (hash === '#/s3') return <S3WritePage />
  if (hash === '#/s4') return <S4LiveTestPage />
  if (hash === '#/demo-os50g') {
    const raws = os50gBank.patches.map((h) => h.split(' ').map((x) => parseInt(x, 16)))
    return <EditorPage key={hash} initial={() => ({ ...initBank(3.1, raws.map(patchFromDevice), raws), current: os50gBank.originalProgram })} />
  }
  if (hash === '#/demo') return <EditorPage key={hash} initial={() => initBank(FAKE_FIRMWARE, fakeBank())} />
  return <PedalEditorPage />
}
