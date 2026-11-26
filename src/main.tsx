import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { initRouteAnnouncer } from './a11y/routeAnnouncer.ts'
import { AuthProvider } from './auth/AuthProvider.tsx'
import './index.css'
import { RoleProvider } from './roles/RoleProvider.tsx'
import { router } from './routes/router.tsx'
import { initViewportScale } from './styles/viewportScale.ts'

initViewportScale()
initRouteAnnouncer(router)

// 개발 서버에서만 역할 미리보기를 연다. 운영 빌드에서는 이 줄과 컴포넌트 코드가 제외된다.
const DevRoleSwitcher = import.meta.env.DEV
  ? lazy(async () => ({
      default: (await import('./roles/DevRoleSwitcher.tsx')).DevRoleSwitcher,
    }))
  : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <RoleProvider>
        <RouterProvider router={router} />
        {DevRoleSwitcher && (
          <Suspense fallback={null}>
            <DevRoleSwitcher />
          </Suspense>
        )}
      </RoleProvider>
    </AuthProvider>
  </StrictMode>,
)
