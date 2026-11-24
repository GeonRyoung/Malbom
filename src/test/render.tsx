import { render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { AuthProvider } from '../auth/AuthProvider.tsx'
import { RoleProvider } from '../roles/RoleProvider.tsx'
import { routes } from '../routes/router.tsx'

/** 실제 앱과 같은 경로·제공자로 그린다. 주소는 메모리에 두어 테스트끼리 섞이지 않는다. */
export function renderApp(path: string, state?: unknown) {
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname: path, state }] })
  render(
    <AuthProvider>
      <RoleProvider>
        <RouterProvider router={router} />
      </RoleProvider>
    </AuthProvider>,
  )
  return router
}
