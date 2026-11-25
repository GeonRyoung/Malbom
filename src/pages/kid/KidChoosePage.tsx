import { Link } from 'react-router'
import { PATHS } from '../../routes/paths.ts'
import { categories, words } from '../practice/material.ts'
import { kidGuidePath } from './kidWords.ts'
import './Kid.css'

/**
 * 내가 고른 연습(시안 14의 "내가 고른 것"): 단어를 큰 버튼으로 골라 학습 지도(15)로 갑니다.
 * 시안에는 단어 고르기 화면이 따로 없어서, 단어를 소리 종류별로 묶어 보여 줍니다.
 */
export function KidChoosePage() {
  return (
    <div className="kchoose">
      <header className="kchoose__head">
        <div>
          <h1 className="khome__title">어떤 단어를 해 볼까요?</h1>
          <p className="khome__sub">쉬워도 괜찮아요. 하나만 골라 봐요.</p>
        </div>
        <Link to={PATHS.kidHome} className="kid-btn kid-btn--secondary">
          돌아가기
        </Link>
      </header>
      {categories.map(([id, name]) => {
        const group = words.filter((word) => word.category === id)
        if (group.length === 0) return null
        return (
          <section key={id} className="kchoose__group" aria-label={name}>
            <h2 className="kchoose__name">{name}</h2>
            <ul className="kchoose__words">
              {group.map((word) => (
                <li key={word.id}>
                  <Link to={kidGuidePath({ key: word.id })} className="kchoose__word">
                    {word.text}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
