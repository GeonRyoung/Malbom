import { Link } from 'react-router'
import { PATHS } from '../routes/paths.ts'

export function NotFoundPage() {
  return (
    <section>
      <h1>페이지를 찾을 수 없어요</h1>
      <p>주소가 잘못되었거나 이동된 페이지예요.</p>
      <Link to={PATHS.home}>처음으로 돌아가기</Link>
    </section>
  )
}
