import { isCsrfResponse } from './guards.ts'
import type { FieldError } from './types.ts'

/** 개발 서버는 /api를 백엔드로 프록시하고, 운영에서도 같은 출처의 /api를 전제로 합니다. */
const API_BASE = '/api/v1'

/** 서버에 닿지 못했을 때 쓰는 status 값 */
const NETWORK_ERROR_STATUS = 0

/** 계약의 공통 오류(application/problem+json)를 담는 오류입니다. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId?: string
  readonly resourceId?: string
  readonly errors: FieldError[]
  /** 429 응답의 Retry-After(초) */
  readonly retryAfter?: number

  constructor(init: {
    status: number
    code: string
    detail: string
    requestId?: string
    resourceId?: string
    errors?: FieldError[]
    retryAfter?: number
  }) {
    super(init.detail)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.requestId = init.requestId
    this.resourceId = init.resourceId
    this.errors = init.errors ?? []
    this.retryAfter = init.retryAfter
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  /** 요청에 더할 헤더(예: 낙관적 잠금용 If-Match). */
  headers?: Record<string, string>
}

interface ValidatedRequestOptions<T> extends RequestOptions {
  /** 응답 본문이 기대한 모양인지 확인하는 타입 가드. 통과하지 못하면 INVALID_RESPONSE 오류입니다. */
  validate: (value: unknown) => value is T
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
      resourceId: typeof problem.resourceId === 'string' ? problem.resourceId : undefined,
      errors: Array.isArray(problem.errors) ? problem.errors : [],
    })
  } catch {
    // 프록시 오류 등으로 JSON이 아닌 응답이 온 경우
    return new ApiError({ ...base, code: 'UNKNOWN_ERROR', detail: '요청을 처리하지 못했어요.' })
  }
}

function invalidResponseError(response: Response): ApiError {
  return new ApiError({
    status: response.status,
    code: 'INVALID_RESPONSE',
    detail: '서버 응답 형식이 올바르지 않아요. 연결된 서버를 확인해 주세요.',
  })
}

/** 성공 응답의 본문을 JSON으로 읽고 validate로 확인합니다. 어느 하나라도 어긋나면 INVALID_RESPONSE를 던집니다. */
async function parseValidated<T>(
  response: Response,
  validate: (value: unknown) => value is T,
): Promise<T> {
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!contentType.toLowerCase().includes('json')) throw invalidResponseError(response)

  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw invalidResponseError(response)
  }
  if (!validate(data)) throw invalidResponseError(response)
  return data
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
      const data = await parseValidated(response, isCsrfResponse)
      csrfToken = data.csrfToken
      return data.csrfToken
    })
    .finally(() => {
      csrfInFlight = null
    })
  return csrfInFlight
}

/**
 * 요청을 보내고 성공(2xx) 응답을 그대로 돌려줍니다. 본문은 읽지 않습니다.
 * - 쓰기 요청(GET 외)에는 X-CSRF-Token을 붙이고, CSRF_FAILED면 토큰을 새로 받아 한 번 다시 시도합니다.
 * - 오류 응답은 ApiError로 던집니다.
 */
async function request(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? 'GET'
  const isWrite = method !== 'GET'

  for (let attempt = 0; ; attempt += 1) {
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (isWrite) headers['X-CSRF-Token'] = await ensureCsrfToken()

    const response = await send(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    })

    if (response.ok) return response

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

/**
 * 백엔드 API를 호출하고 JSON 응답을 validate로 확인한 뒤 돌려줍니다.
 * 본문이 JSON이 아니거나 validate를 통과하지 못하면 INVALID_RESPONSE ApiError를 던집니다.
 */
export async function apiRequest<T>(path: string, options: ValidatedRequestOptions<T>): Promise<T> {
  const response = await request(path, options)
  return parseValidated(response, options.validate)
}

/**
 * apiRequest와 같지만 응답의 ETag도 함께 돌려줍니다.
 * 낙관적 잠금을 쓰는 수정 요청(If-Match)에 이 값을 그대로 보냅니다.
 */
export async function apiRequestWithEtag<T>(
  path: string,
  options: ValidatedRequestOptions<T>,
): Promise<{ data: T; etag: string | null }> {
  const response = await request(path, options)
  const data = await parseValidated(response, options.validate)
  return { data, etag: response.headers.get('ETag') }
}

/** 본문이 없는 엔드포인트(예: 로그아웃)용입니다. 성공 여부만 확인하고 본문은 읽지 않습니다. */
export async function apiRequestVoid(path: string, options: RequestOptions = {}): Promise<void> {
  await request(path, options)
}

/**
 * 파일(예: CSV)을 내려받는 요청용입니다. 성공(2xx)이면 본문을 Blob으로 돌려주고, 오류는 ApiError로 던집니다.
 * 로그인 쿠키가 필요한 파일이라 주소로 바로 열지 않고 이 함수로 받아서 저장합니다.
 */
export async function apiRequestBlob(path: string, options: RequestOptions = {}): Promise<Blob> {
  const response = await request(path, {
    ...options,
    headers: { Accept: '*/*', ...options.headers },
  })
  return response.blob()
}
