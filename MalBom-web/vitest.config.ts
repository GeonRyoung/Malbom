import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// vite.config.ts는 개발 서버용 프록시 설정(VITE_API_PROXY_TARGET 필수)이 들어 있어 테스트에서는 쓰지 않는다.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
})
