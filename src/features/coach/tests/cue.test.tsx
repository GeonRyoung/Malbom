// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ChildCards } from '../FixedCards'

afterEach(cleanup)
const id = 'synthetic-contract-only'
const row = { code: 'SYLLABLE_DIFFERENCE', target_char_index: 0, target_syllable: '꽃' }
const card = { code: row.code, schema_version: 'therapist-card.v1-draft', utterance_id: id, syllables: [row] }
const ref = { schemaVersion: 'practice-cue.v1', catalogVersion: 'pilot-1.0.0', utteranceId: id,
  exampleId: 'P18-003', targetCharIndex: 0, targetSyllable: '꽃' }
const present = (c: unknown, r: unknown) => render(<ChildCards card={c} practiceCue={r} utteranceId={id} onRecordAgain={()=>{}} />)
it.each([null, undefined, [], {}, { ...ref, schemaVersion: 'v2' }, { ...ref, utteranceId: 'older' },
  {...ref, targetCharIndex: '0'}, {...ref, targetSyllable: '나'}, {...ref, exampleId:'P18-004'},
  {...ref, catalogVersion:'pilot-1.0.1'}, {...ref, rawAudio:'not-data'}])('withholds unsupported reference %#', (bad) => {
  present(card, bad)
  expect(screen.queryByRole('region', {name:'고정 연습 문구'})).toBeNull()
  expect(screen.getByText('꽃')).toBeTruthy()
})
it.each([{...card, utterance_id:'older'}, {...card, code:'REVIEW_REQUIRED', syllables:[]},
  {...card, code:'TARGET_MATCH', syllables:[]}, {...card, syllables:[{...row,target_char_index:1}]},
  {...card, syllables:[{...row,target_syllable:'나'}]}])('withholds stale/uncertain/unbound card %#', bad=>{
  present(bad,ref)
  expect(screen.queryByRole('region', {name:'고정 연습 문구'})).toBeNull()
})
it('contract only: renders the catalog, not response prose', ()=>{
  present({...card, message:'DO-NOT-RENDER'}, ref)
  expect(screen.getByRole('region', {name:'고정 연습 문구'}).querySelectorAll('li')).toHaveLength(3)
  expect(screen.getByText(/KN-PRON-18 · 팀 작성 설명 · 전문가 검수 전/)).toBeTruthy()
  expect(screen.queryByText('DO-NOT-RENDER')).toBeNull()
})
