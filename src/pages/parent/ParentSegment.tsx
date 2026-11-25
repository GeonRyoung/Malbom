import { NavLink } from 'react-router'
import { PATHS } from '../../routes/paths.ts'
import './ParentSegment.css'

/** 시안 23·24 위쪽의 "치료사 피드백 / 연습 결과" 구분. 두 화면을 오가는 링크입니다. */
export function ParentSegment() {
  return (
    <nav className="pseg" aria-label="피드백 보기">
      <NavLink to={PATHS.parentFeedback} end className="pseg__link">
        치료사 피드백
      </NavLink>
      <NavLink to={PATHS.parentResults} className="pseg__link">
        연습 결과
      </NavLink>
    </nav>
  )
}
