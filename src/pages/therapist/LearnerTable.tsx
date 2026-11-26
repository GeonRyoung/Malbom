import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { listInstitutionLearners } from '../../api/institution.ts'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { therapistUserPath } from '../../routes/paths.ts'
import { learnerStageLabel, learnerStatus, learnerTypeLabel } from '../../utils/learner.ts'
import './LearnerTable.css'

/** 이름 검색을 입력이 멈춘 뒤에 서버로 보내는 대기 시간(ms) */
const SEARCH_DELAY = 300

interface LearnerTableProps {
  institutionId: string
  /** 값이 바뀌면 목록을 다시 불러옵니다(예: 이용자를 초대한 뒤). */
  reloadKey?: number
}

/**
 * 내가 담당하는 이용자 표(Figma 02 이용자 카드): 이름 검색, 이름·구분·현재 단계·상태. 이름을 누르면 이용자 상세(04)로 갑니다.
 * 시안의 이번 주 연습·과제 수행·마지막 연습은 목록 API에 없어서 보여 주지 않습니다(#58).
 */
export function LearnerTable({ institutionId, reloadKey = 0 }: LearnerTableProps) {
  const titleId = useId()
  const [query, setQuery] = useState('')
  const [applied, setApplied] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(query.trim()), SEARCH_DELAY)
    return () => window.clearTimeout(timer)
  }, [query])

  const { load, reload } = useLoad(
    (signal) => listInstitutionLearners(institutionId, { q: applied }, signal),
    [institutionId, applied, reloadKey],
  )

  return (
    <section className="learners" aria-labelledby={titleId}>
      <div className="learners__head">
        <h2 id={titleId} className="learners__title">
          이용자
        </h2>
        <input
          type="search"
          className="learners__search"
          aria-label="이름으로 찾기"
          placeholder="이름으로 찾기"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <ErrorState
          type="block"
          title="이용자 목록을 불러오지 못했어요"
          description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {load.status === 'ready' &&
        (load.data.length === 0 ? (
          <EmptyState
            title={applied ? '찾는 이용자가 없어요' : '아직 담당하는 이용자가 없어요'}
            description={
              applied
                ? '이름을 다시 확인해 주세요.'
                : '이용자를 초대하면 이곳에서 이번 주 연습을 확인할 수 있어요.'
            }
          />
        ) : (
          <table className="learners__table">
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">구분</th>
                <th scope="col">현재 단계</th>
                <th scope="col">상태</th>
              </tr>
            </thead>
            <tbody>
              {load.data.map((learner) => {
                const status = learnerStatus(learner)
                return (
                  <tr key={learner.learnerId}>
                    <th scope="row">
                      <Link to={therapistUserPath(learner.learnerId)} className="learners__name">
                        <span className="learners__avatar" aria-hidden="true">
                          {[...learner.alias][0]}
                        </span>
                        {learner.alias}
                      </Link>
                    </th>
                    <td>{learnerTypeLabel(learner)}</td>
                    <td>{learnerStageLabel(learner)}</td>
                    <td>
                      <span className={`learners__badge learners__badge--${status.tone}`}>
                        {status.label}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ))}
    </section>
  )
}
