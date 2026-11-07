import type { CsrfResponse, FieldError } from './types.ts'

/** 개발 서버는 /api를 백엔드로 프록시하고, 운영에서도 같은 출처의 /api를 전제로 합니다. */
const API_BASE = '/api/v1'

/** 서버에 닿지 못했을 때 쓰는 status 값 */
const NETWORK_ERROR_STATUS = 0

/** 계약의 공통 오류(application/problem+json)를 담는 오류입니다. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId?: string
  readonly errors: FieldError[]
  /** 429 응답의 Retry-After(초) */
  readonly retryAfter?: number

  constructor(init: {
    status: number
    code: string
    detail: string
    requestId?: string
    errors?: FieldError[]
    retryAfter?: number
  }) {
    super(init.detail)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.requestId = init.requestId
    this.errors = init.errors ?? []
    this.retryAfter = init.retryAfter
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

// CSRF 토큰은 세션과 짝이라 로그인·로그아웃 때마다 바뀝니다. 저장소에 두지 않고 메모리에만 보관합니다.
let csrfToken: string | null = null
let csrfInFlight: Promise<string> | null = null

export function setCsrfToken(token: string) {
  csrfToken = token
}

export function clearCsrfToken() {
  csrfToken = null
}

// 로그인이 필요한 요청이 401(AUTHENTICATION_REQUIRED)을 받으면 인증 계층에 알립니다.
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler
}

async function toApiError(response: Response): Promise<ApiError> {
  const retryAfter = Number(response.headers.get('Retry-After'))
  const base = {
    status: response.status,
    retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  }

  try {
    const problem = await response.json()
    return new ApiError({
      ...base,
      code: typeof problem.code === 'string' ? problem.code : 'UNKNOWN_ERROR',
      detail: typeof problem.detail === 'string' ? problem.detail : '요청을 처리하지 못했어요.',
      requestId: typeof problem.requestId === 'string' ? problem.requestId : undefined,
      errors: Array.isArray(problem.errors) ? problem.errors : [],
    })
  } catch {
    // 프록시 오류 등으로 JSON이 아닌 응답이 온 경우
    return new ApiError({ ...base, code: 'UNKNOWN_ERROR', detail: '요청을 처리하지 못했어요.' })
  }
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError({
      status: NETWORK_ERROR_STATUS,
      code: 'NETWORK_ERROR',
      detail: '네트워크 연결을 확인해 주세요.',
    })
  }
}

/** 저장된 CSRF 토큰을 돌려주고, 없으면 서버에서 받아 옵니다. 동시에 여러 번 부르면 한 번만 요청합니다. */
async function ensureCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken
  csrfInFlight ??= send('/auth/csrf', { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      if (!response.ok) throw await toApiError(response)
      const data: CsrfResponse = await response.json()
      csrfToken = data.csrfToken
      return data.csrfToken
    })
    .finally(() => {
      csrfInFlight = null
    })
  return csrfInFlight
}

/**
 * 백엔드 API를 호출하고 JSON 응답을 돌려줍니다. 204는 undefined입니다.
 * - 쓰기 요청(GET 외)에는 X-CSRF-Token을 붙이고, CSRF_FAILED면 토큰을 새로 받아 한 번 다시 시도합니다.
 * - 오류 응답은 ApiError로 던집니다.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const isWrite = method !== 'GET'

  for (let attempt = 0; ; attempt += 1) {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (isWrite) headers['X-CSRF-Token'] = await ensureCsrfToken()

    const response = await send(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    })

    if (response.ok) {
      return (response.status === 204 ? undefined : await response.json()) as T
    }

    const error = await toApiError(response)

    if (isWrite && attempt === 0 && error.code === 'CSRF_FAILED') {
      clearCsrfToken()
      continue
    }
    if (error.status === 401 && error.code === 'AUTHENTICATION_REQUIRED') {
      unauthorizedHandler?.()
    }
    throw error
  }
}
