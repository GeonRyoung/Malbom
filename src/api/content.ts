import { apiRequest } from './client.ts'
import { isContentCategoryList, isContentDetail, isContentList, isRecord } from './guards.ts'
import type { ContentCategory, ContentDetail, ContentList, ContentSummary } from './types.ts'

export interface PracticeCatalog {
  categories: { id: string; name: string }[]
  words: { id: string; text: string; pron: string; category: string }[]
}

export function getPracticeCatalog(signal?: AbortSignal): Promise<PracticeCatalog> {
  return apiRequest('/practice-catalog', {
    signal,
    validate: (v): v is PracticeCatalog =>
      isRecord(v) &&
      Array.isArray(v.categories) &&
      Array.isArray(v.words) &&
      v.categories.every(
        (c) => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string',
      ) &&
      v.words.every(
        (w) =>
          isRecord(w) &&
          typeof w.id === 'string' &&
          typeof w.text === 'string' &&
          typeof w.pron === 'string' &&
          typeof w.category === 'string',
      ),
  })
}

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

/** 모든 페이지의 연습 콘텐츠를 이어서 가져옵니다(과제 배정에서 전체 목록에서 고를 때). 페이지가 너무 많으면 앞의 20쪽까지만 받습니다. */
export async function getAllContents(signal?: AbortSignal): Promise<ContentSummary[]> {
  const items: ContentSummary[] = []
  for (let page = 1; page <= 20; page += 1) {
    const result = await getContents({ page }, signal)
    items.push(...result.items)
    if (page >= result.page.totalPages) break
  }
  return items
}

/** 콘텐츠 하나의 상세(입모양 가이드 단계 `guideSteps` 포함). 없으면 404(`NOT_FOUND`)입니다. */
export function getContent(contentId: string, signal?: AbortSignal): Promise<ContentDetail> {
  return apiRequest(`/contents/${encodeURIComponent(contentId)}`, {
    signal,
    validate: isContentDetail,
  })
}
