import { Link } from 'react-router'
import { listUnreadGiftNotices } from '../../api/notifications.ts'
import starIcon from '../../assets/icons/sticker-star.svg'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { toSeoulDate } from '../../utils/date.ts'
import { formatMonthDayWeekday, todayInSeoul } from '../../utils/week.ts'

/**
 * 부모 홈의 "선물 소식" 카드(Figma 45 선물 알림의 앱 안 알림).
 * 서버가 선물 요청·스티커 목표 달성·구매 기록에 알림을 만들지만 종류는 모두 "gift"라서
 * 무슨 일인지는 말하지 않고, 안 읽은 소식이 있다는 것과 가장 최근 시각만 알려 선물 스티커판으로 안내합니다.
 * 선물 스티커판을 열면 읽음 처리됩니다(ParentGiftBoardPage).
 * 알림을 못 불러오면 홈의 나머지에 영향이 없도록 카드만 숨깁니다.
 */
export function GiftNoticeCard({ learnerId }: { learnerId: string }) {
  const { load } = useLoad((signal) => listUnreadGiftNotices(learnerId, signal), [learnerId])
  if (load.status !== 'ready' || load.data.length === 0) return null

  const notices = load.data
  // 목록은 최신순이지만 순서에 기대지 않고 가장 늦은 시각을 고릅니다.
  const latest = notices.map((notice) => notice.createdAt).reduce((a, b) => (a > b ? a : b))
  const day = toSeoulDate(new Date(latest))

  return (
    <section className="hov__notice" aria-labelledby="hov-notice">
      <span className="hov__sticker hov__sticker--star" aria-hidden="true">
        <img src={starIcon} alt="" width={15} height={15} />
      </span>
      <div className="hov__notice-text">
        <h2 id="hov-notice" className="hov__notice-title">
          선물 소식이 {notices.length}개 있어요
        </h2>
        <p className="hov__notice-sub">
          {day === todayInSeoul() ? '오늘' : formatMonthDayWeekday(day)} 도착했어요
        </p>
      </div>
      <Link to={PATHS.parentGifts} className="hov__sticker-link">
        확인하기
      </Link>
    </section>
  )
}
