import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // 기본값을 두지 않는다. 흔한 포트(localhost:8080)를 기본으로 쓰면 이 PC의 다른 앱 백엔드가
  // 대신 응답하고, 로그인 정보(이메일·비밀번호)가 엉뚱한 서버로 전달될 수 있다.
  const proxyTarget = env.VITE_API_PROXY_TARGET?.trim()
  if (command === 'serve') {
    if (!proxyTarget) {
      throw new Error(
        'VITE_API_PROXY_TARGET이 설정되지 않았습니다. .env.local에 백엔드(MalBom-was) 주소를 지정하세요. (.env.example 참고)',
      )
    }
    if (!/^https?:\/\/[^/\s]+/.test(proxyTarget)) {
      throw new Error(`VITE_API_PROXY_TARGET이 올바른 http(s) 주소가 아닙니다: ${proxyTarget}`)
    }
  }

  return {
    plugins: [react()],
    optimizeDeps: { include: ['onnxruntime-web/wasm'] },
    server: {
      // 백엔드의 ALLOWED_ORIGINS(쓰기 요청 Origin 검사)에 맞추기 위해 포트를 고정한다.
      port: 5173,
      strictPort: true,
      // 백엔드에 CORS 설정이 없어, 개발 중에는 /api 요청을 프록시로 전달한다.
      proxy: {
        '/avatar/': { target: proxyTarget, changeOrigin: true },
        '/avatar-licenses/': { target: proxyTarget, changeOrigin: true },
        '/vendor/three/': { target: proxyTarget, changeOrigin: true },
        '/vendor/utils/': { target: proxyTarget, changeOrigin: true },
        '/vendor/mediapipe/': { target: proxyTarget, changeOrigin: true },
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  }
})
