import { apiRequest } from './client.ts'
import { isContentCategoryList, isContentDetail, isContentList } from './guards.ts'
import type { ContentCategory, ContentDetail, ContentList } from './types.ts'

/** 연습 콘텐츠의 카테고리 목록(정렬 순서대로). 로그인 없이 조회할 수 있습니다. */
export async function getContentCategories(signal?: AbortSignal): Promise<ContentCategory[]> {
  const { items } = await apiRequest('/content-categories', {
    signal,
    validate: isContentCategoryList,
  })
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder)
}

interface ContentQuery {
  categoryId?: string
  /** 한 번에 가져올 개수(1~100). 기본 100 */
  pageSize?: number
  page?: number
}

/** 연습 콘텐츠(단어·문장) 목록. 로그인 없이 조회할 수 있습니다. */
export function getContents(query: ContentQuery = {}, signal?: AbortSignal): Promise<ContentList> {
  const params = new URLSearchParams({ pageSize: String(query.pageSize ?? 100) })
  if (query.page) params.set('page', String(query.page))
  if (query.categoryId) params.set('categoryId', query.categoryId)
  return apiRequest(`/contents?${params}`, { signal, validate: isContentList })
}

/** 콘텐츠 하나의 상세(입모양 가이드 단계 `guideSteps` 포함). 없으면 404(`NOT_FOUND`)입니다. */
export function getContent(contentId: string, signal?: AbortSignal): Promise<ContentDetail> {
  return apiRequest(`/contents/${encodeURIComponent(contentId)}`, {
    signal,
    validate: isContentDetail,
  })
}
