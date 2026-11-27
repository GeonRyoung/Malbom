import { vi } from 'vitest'

export interface ApiCall {
  method: string
  path: string
  query: URLSearchParams
  headers: Headers
  body: unknown
}

type Reply = Response | object
type Handler = Reply | ((call: ApiCall) => Reply | Promise<Reply>)

/** 성공 응답(JSON). ETag 같은 헤더는 headers로 넘긴다. */
export function json(data: unknown, init: { status?: number; headers?: HeadersInit } = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

/** 백엔드 계약의 오류 응답(application/problem+json). */
export function problem(status: number, code: string, detail = '요청을 처리하지 못했어요.') {
  return new Response(JSON.stringify({ status, code, detail }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

const emptyUsage = {
  from: '2026-01-01',
  to: '2026-01-07',
  timezone: 'Asia/Seoul',
  learners: 0,
  participating: 0,
  notPracticed: 0,
  attempts: 0,
  daily: [],
  assignedOccurrences: 0,
  completedOccurrences: 0,
  completionRate: null,
}

const DEFAULTS: Record<string, Handler> = {
  'GET /auth/csrf': {
    csrfToken: 'csrf-anonymous',
    authenticated: false,
    userId: null,
    expiresAt: '',
  },
  'GET /health': {},
  // 로그인한 화면은 역할을 정하려고 이 API를 부른다. 기본은 아무 소속도 없는 계정이다.
  'GET /me/context': { memberships: [], familyLearners: [] },
  // 아이 화면은 선물 소식(승인 기다리는 중 등)을 이 API로 확인한다. 기본은 요청한 선물이 없는 상태다.
  'GET /learners/learner-9/gift-requests': { items: [] },
  // 아이 화면은 시작 평가를 마쳤는지 이 API로 확인한다. 기본은 평가를 마친 두 번째부터인 아이다.
  'GET /learners/learner-9/assessments': {
    items: [
      {
        id: 'assessment-done',
        learnerId: 'learner-9',
        kind: 'assessment',
        status: 'completed',
        revision: 1,
        createdAt: '2026-11-01T00:00:00.000Z',
        assessmentKind: 'initial',
      },
    ],
  },
  // 치료사 홈(대시보드)이 부르는 API의 기본 응답: 아무도 없는 기관. 필요한 테스트가 덮어쓴다.
  'GET /institutions/institution-1/dashboard': () => json(emptyUsage),
  'GET /institutions/institution-1/statistics': () => json(emptyUsage),
  'GET /institutions/institution-1/learners': { items: [] },
  'GET /institutions/institution-1/subscription': () => problem(403, 'FORBIDDEN'),
}

/**
 * 백엔드(/api/v1)를 가짜로 바꾼다. 키는 "메서드 경로"(예: "POST /auth/login")이고, 값은 응답 객체나 함수다.
 * 등록하지 않은 요청이 오면 테스트가 바로 실패하도록 오류를 던진다(몰래 실제 서버로 나가지 않는다).
 * 돌려주는 calls로 어떤 요청이 어떤 내용으로 나갔는지 확인한다.
 */
export function mockApi(handlers: Record<string, Handler>) {
  const calls: ApiCall[] = []
  const table = { ...DEFAULTS, ...handlers }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost')
      const method = (init.method ?? 'GET').toUpperCase()
      const path = url.pathname.replace(/^\/api\/v1/, '')
      const call: ApiCall = {
        method,
        path,
        query: url.searchParams,
        headers: new Headers(init.headers),
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      }
      calls.push(call)

      const handler = table[`${method} ${path}`]
      if (handler === undefined) throw new Error(`테스트에 등록하지 않은 요청: ${method} ${path}`)
      const reply = typeof handler === 'function' ? await handler(call) : handler
      return reply instanceof Response ? reply : json(reply)
    }),
  )

  return {
    calls,
    /** 지금까지 나간 요청 중 해당 메서드·경로만 */
    requests: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.path === path),
  }
}
