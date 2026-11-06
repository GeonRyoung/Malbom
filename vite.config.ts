import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react()],
    server: {
      // 백엔드의 ALLOWED_ORIGINS(쓰기 요청 Origin 검사)에 맞추기 위해 포트를 고정한다.
      port: 5173,
      strictPort: true,
      // 백엔드에 CORS 설정이 없어, 개발 중에는 /api 요청을 프록시로 전달한다.
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
  }
})
