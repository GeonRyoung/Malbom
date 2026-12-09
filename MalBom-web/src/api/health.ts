import { apiRequest } from './client.ts'
import { isHealthResponse } from './guards.ts'
import type { HealthResponse } from './types.ts'

/** 서비스가 요청을 받을 준비가 됐는지 확인합니다. 준비되지 않았거나 닿지 못하면 ApiError를 던집니다. */
export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest('/health', { signal, validate: isHealthResponse })
}
