import { render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { AuthProvider } from '../auth/AuthProvider.tsx'
import { RoleProvider } from '../roles/RoleProvider.tsx'
import { routes } from '../routes/router.tsx'

/**
 * 실제 앱과 같은 경로·제공자로 그린다. 주소는 메모리에 두어 테스트끼리 섞이지 않는다.
 * path에 `?쿼리`와 `#조각`(메일 링크의 토큰 등)을 함께 쓸 수 있다.
 */
export function renderApp(path: string, state?: unknown) {
  const hashAt = path.indexOf('#')
  const hash = hashAt === -1 ? '' : path.slice(hashAt)
  const rest = hashAt === -1 ? path : path.slice(0, hashAt)
  const searchAt = rest.indexOf('?')
  const pathname = searchAt === -1 ? rest : rest.slice(0, searchAt)
  const search = searchAt === -1 ? '' : rest.slice(searchAt)
  const router = createMemoryRouter(routes, {
    initialEntries: [{ pathname, search, hash, state }],
  })
  render(
    <AuthProvider>
      <RoleProvider>
        <RouterProvider router={router} />
      </RoleProvider>
    </AuthProvider>,
  )
  return router
}
