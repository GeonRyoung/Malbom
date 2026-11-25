import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import {
  createReportExport,
  downloadReportExport,
  getLearnerStatistics,
  getMonthlyReport,
  listInstitutionLearners,
} from '../../api/institution.ts'
import type { MonthlyReport, OrgLearner, UsageView } from '../../api/types.ts'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { StatTile } from '../../components/StatTile.tsx'
import { Switch } from '../../components/Switch.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { saveBlob } from '../../utils/download.ts'
import { learnerStageLabel } from '../../utils/learner.ts'
import { addMonths, formatMonth, formatPercent, monthRange } from '../../utils/percent.ts'
import { todayInSeoul } from '../../utils/week.ts'
import { NoInstitution } from './NoInstitution.tsx'
import './ReportsPage.css'

function exportMessage(error: unknown): string {
  const generic = '보고서를 만들지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'EXPORT_EXPIRED')
    return '보고서의 받을 수 있는 시간이 지났어요. 다시 내보내 주세요.'
  if (error.code === 'NETWORK_ERROR' || error.code === 'SERVICE_UNAVAILABLE') return error.message
  if (error.code === 'RATE_LIMITED') return error.message
  return generic
}

/** 지난달과 비교한 문구. 지난달 값을 못 받았으면 보여 주지 않습니다. */
function participatingCaption(current: UsageView, previous: UsageView | null): string | undefined {
  if (!previous) return undefined
  const diff = current.participating - previous.participating
  if (diff === 0) return '지난달과 같아요'
  return diff > 0 ? `지난달보다 ${diff}명 늘었어요` : `지난달보다 ${-diff}명 줄었어요`
}

interface LearnerMonth {
  learner: OrgLearner
  /** 그 달 통계. 받지 못했으면 null */
  stats: UsageView | null
}

function LearnerTable({ rows }: { rows: LearnerMonth[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState title="이용 중인 이용자가 없어요" description="이용자가 생기면 이곳에 모여요." />
    )
  }
  return (
    <table className="reports__table">
      <thead>
        <tr>
          <th scope="col">이름</th>
          <th scope="col">현재 단계</th>
          <th scope="col">연습한 날</th>
          <th scope="col">연습 횟수</th>
          <th scope="col">모두 맞은 비율</th>
          <th scope="col">시작 평가</th>
          <th scope="col">마침 평가</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ learner, stats }) => (
          <tr key={learner.learnerId}>
            <th scope="row">{learner.alias}</th>
            <td>{learnerStageLabel(learner)}</td>
            <td>{stats ? `${stats.daily.length}일` : '—'}</td>
            <td>{stats ? `${stats.attempts}회` : '—'}</td>
            <td className="reports__strong">{formatPercent(stats?.combinedAccuracy)}</td>
            <td>{stats && (stats.initialAssessments ?? 0) > 0 ? '완료' : '—'}</td>
            <td>{stats && (stats.finalAssessments ?? 0) > 0 ? '완료' : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * 보호자·교육청 제출용 내보내기 상태: 이름을 가린 요약본(기본) 또는 이름과 선택한 다음 목표가 들어간 요약본을 CSV로 받습니다.
 * 위쪽 "CSV로 내보내기"와 오른쪽 카드의 "내보내기"가 같은 상태를 씁니다.
 */
function useReportExport(institutionId: string, month: string) {
  const [anonymize, setAnonymize] = useState(true)
  const [included, setIncluded] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()
  // 같은 내용을 다시 요청할 때(네트워크 오류 뒤 재시도) 같은 키를 써서 중복 생성을 막습니다.
  const pending = useRef<{ signature: string; key: string }>(undefined)

  function toggleGoal(learnerId: string, checked: boolean) {
    setIncluded((current) =>
      checked ? [...current, learnerId] : current.filter((id) => id !== learnerId),
    )
  }

  async function exportReport() {
    if (busy) return
    const request = {
      month,
      format: 'csv' as const,
      anonymize,
      includedGoals: anonymize ? [] : included,
    }
    const signature = JSON.stringify(request)
    if (pending.current?.signature !== signature) {
      pending.current = { signature, key: crypto.randomUUID() }
    }
    setBusy(true)
    setMessage(undefined)
    try {
      const created = await createReportExport(institutionId, request, pending.current.key)
      const file = await downloadReportExport(created.exportId)
      saveBlob(file, `monthly-report-${month}.csv`)
      setMessage({ kind: 'ok', text: '보고서(CSV)를 내려받았어요.' })
    } catch (error) {
      setMessage({ kind: 'error', text: exportMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return { anonymize, setAnonymize, included, toggleGoal, busy, message, exportReport }
}

type ReportExportState = ReturnType<typeof useReportExport>

interface ExportCardProps {
  report: MonthlyReport
  state: ReportExportState
}

function ExportCard({ report, state }: ExportCardProps) {
  const { anonymize, setAnonymize, included, toggleGoal, busy, message, exportReport } = state

  return (
    <>
      <section className="reports__card" aria-labelledby="reports-goals">
        <div className="reports__card-head">
          <h2 id="reports-goals" className="reports__card-title">
            다음 목표
          </h2>
          <span className="reports__tag">보고서에 포함</span>
        </div>
        {report.nextGoals.length === 0 ? (
          <p className="reports__hint">치료사가 정한 다음 목표가 아직 없어요.</p>
        ) : (
          <ul className="reports__goals">
            {report.nextGoals.map((goal) => (
              <li key={goal.learnerId} className="reports__goal">
                <Checkbox
                  label={
                    <>
                      <strong>{goal.alias}</strong> <span>{goal.nextGoal}</span>
                    </>
                  }
                  checked={included.includes(goal.learnerId)}
                  disabled={anonymize}
                  onChange={(event) => toggleGoal(goal.learnerId, event.target.checked)}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="reports__hint">
          {anonymize
            ? '이름을 가리면 다음 목표는 보고서에 들어가지 않아요.'
            : '고른 이용자의 다음 목표가 보고서에 이름과 함께 들어가요.'}
        </p>
      </section>

      <section className="reports__card reports__notes" aria-labelledby="reports-notes">
        <h2 id="reports-notes" className="reports__card-title">
          이 보고서를 볼 때 알아두세요
        </h2>
        <ul className="reports__list">
          <li>점수가 아니라 “입술·소리가 모두 맞은 비율”이에요.</li>
          <li>혀 위치는 직접 재지 못하고 입 모양과 소리로 짐작해서 안내해요.</li>
          <li>{report.notice}</li>
        </ul>
      </section>

      <section className="reports__card reports__export" aria-labelledby="reports-export">
        <h2 id="reports-export" className="reports__card-title">
          보호자·교육청 제출용
        </h2>
        <p className="reports__hint">이름을 가린 요약본으로 내보낼 수 있어요.</p>
        <label className="reports__switch">
          <span>이름 가리기</span>
          <Switch checked={anonymize} onChange={setAnonymize} label="이름 가리기" disabled={busy} />
        </label>
        {!anonymize && (
          <p className="reports__warn">
            이름이 들어간 보고서예요. 보호자·교육청에 내기 전에 이름이 맞는지 확인해 주세요.
          </p>
        )}
        {message && (
          <p
            className={
              message.kind === 'ok' ? 'reports__note' : 'reports__note reports__note--error'
            }
            role={message.kind === 'ok' ? 'status' : 'alert'}
          >
            {message.text}
          </p>
        )}
        <Button fullWidth disabled={busy} onClick={exportReport}>
          {busy ? '만드는 중…' : '내보내기'}
        </Button>
      </section>
    </>
  )
}

function Reports({ institutionId, name }: { institutionId: string; name: string }) {
  const thisMonth = todayInSeoul().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  // 달을 옮기면 내보내기 선택(이름 가리기, 고른 목표)도 처음 상태로 시작합니다.
  return (
    <MonthReport
      key={month}
      institutionId={institutionId}
      name={name}
      month={month}
      thisMonth={thisMonth}
      onMonth={setMonth}
    />
  )
}

interface MonthReportProps {
  institutionId: string
  name: string
  month: string
  thisMonth: string
  onMonth: (month: string) => void
}

function MonthReport({ institutionId, name, month, thisMonth, onMonth }: MonthReportProps) {
  const exportState = useReportExport(institutionId, month)

  const { load, reload } = useLoad(
    async (signal) => {
      const { from, to } = monthRange(month)
      // 지난달 비교와 이용자별 표는 덤이라, 못 받아도 이번 달 지표는 보여 줍니다.
      const [report, previous, learners] = await Promise.all([
        getMonthlyReport(institutionId, month, signal),
        getMonthlyReport(institutionId, addMonths(month, -1), signal).catch(() => null),
        listInstitutionLearners(institutionId, {}, signal).catch(() => [] as OrgLearner[]),
      ])
      const active = learners.filter((learner) => learner.status === 'active')
      const settled = await Promise.allSettled(
        active.map((learner) => getLearnerStatistics(learner.learnerId, { from, to }, signal)),
      )
      const rows: LearnerMonth[] = active.map((learner, index) => {
        const result = settled[index]
        return { learner, stats: result.status === 'fulfilled' ? result.value : null }
      })
      return { report, previous: previous?.summary ?? null, rows }
    },
    [institutionId, month],
  )

  const summary = load.status === 'ready' ? load.data.report.summary : null

  return (
    <div className="reports">
      <header className="reports__top">
        <div>
          <h1 className="reports__title">결과 보고서</h1>
          <p className="reports__sub">
            {name} · {formatMonth(month)}
            {summary && ` · 이용자 ${summary.learners}명`} · 참고용 요약 (의료적 진단이 아니에요)
          </p>
        </div>
        <div className="reports__month" role="group" aria-label="보고서 달">
          <Button
            variant="secondary"
            aria-label="이전 달"
            onClick={() => onMonth(addMonths(month, -1))}
          >
            ‹
          </Button>
          <span className="reports__month-label" aria-live="polite">
            {formatMonth(month)}
          </span>
          <Button
            variant="secondary"
            aria-label="다음 달"
            disabled={month >= thisMonth}
            onClick={() => onMonth(addMonths(month, 1))}
          >
            ›
          </Button>
          <Button
            disabled={exportState.busy || load.status !== 'ready'}
            onClick={exportState.exportReport}
          >
            {exportState.busy ? '만드는 중…' : 'CSV로 내보내기'}
          </Button>
        </div>
      </header>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <ErrorState
          type="block"
          title="보고서를 불러오지 못했어요"
          description="기관 관리자만 볼 수 있어요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {load.status === 'ready' && (
        <>
          <section className="reports__tiles" aria-label={`${formatMonth(month)} 요약`}>
            <StatTile
              label="연습에 참여한 이용자"
              value={`${load.data.report.summary.participating} / ${load.data.report.summary.learners}명`}
              caption={participatingCaption(load.data.report.summary, load.data.previous)}
            />
            <StatTile
              label="입술·소리 모두 맞은 비율"
              value={formatPercent(load.data.report.summary.combinedAccuracy)}
              caption="이달 기준"
              tone="brand"
            />
            <StatTile
              label="과제를 끝낸 비율"
              value={formatPercent(load.data.report.summary.completionRate)}
              caption={
                load.data.report.summary.completionRate === null
                  ? '이달에 배정된 과제가 없어요'
                  : `배정 ${load.data.report.summary.assignedOccurrences}회 중 ${load.data.report.summary.completedOccurrences}회`
              }
            />
            <StatTile
              label="시작·마침 평가를 마친 이용자"
              value={
                load.data.report.summary.finalAssessments === undefined
                  ? '—'
                  : `${load.data.report.summary.finalAssessments} / ${load.data.report.summary.learners}명`
              }
              caption={
                load.data.report.summary.initialAssessments === undefined
                  ? undefined
                  : `시작 평가 ${load.data.report.summary.initialAssessments}명 완료`
              }
            />
          </section>

          <div className="reports__grid">
            <section className="reports__card" aria-labelledby="reports-learners">
              <div className="reports__card-head">
                <h2 id="reports-learners" className="reports__card-title">
                  이용자별 이번 달 연습
                </h2>
                <span className="reports__hint">
                  내가 담당하는 이용자 · 입술·소리 모두 맞은 비율
                </span>
              </div>
              <LearnerTable rows={load.data.rows} />
            </section>

            <div className="reports__col">
              <ExportCard report={load.data.report} state={exportState} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Figma 06 · 결과 보고서(#62): 달을 골라 기관의 월별 요약을 보고, 이름을 가린 요약본(CSV)을 내려받습니다. 기관 관리자만 쓸 수 있습니다.
 * 시안과 달라진 점(백엔드 계약 기준):
 * - "시작 평가 → 마침 평가" 변화 표와 "자주 나온 교정 포인트"는 API에 없어(평가 점수·교정 포인트 집계 없음) 이용자별 월 연습 표로 바꿨습니다.
 * - "PDF로 내보내기"는 서버가 CSV만 만들어서 CSV로 내보냅니다.
 */
export function ReportsPage() {
  const institution = useInstitution()
  if (!institution) return <NoInstitution />
  if (!institution.canManage) {
    return (
      <EmptyState
        title="기관 관리자만 볼 수 있어요"
        description="월별 보고서는 기관 관리자에게만 보여요. 필요하면 관리자에게 문의해 주세요."
      />
    )
  }
  return <Reports institutionId={institution.institutionId} name={institution.name} />
}
