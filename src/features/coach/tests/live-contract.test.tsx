/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { clearCsrfToken } from '../../../api/client'
import { PATHS } from '../../../routes/paths'
import { renderApp } from '../../../test/render'

const config = process.env.MALBOM_LIVE_HTTP
it.skipIf(!config)(
  'real Web routes and seven WAS coach operations agree',
  async () => {
    const { url, origin, ids, cookies } = JSON.parse(readFileSync(config!, 'utf8')) as {
      url: string
      origin: string
      ids: Record<string, string>
      cookies: Record<string, string>
    }
    const realFetch = globalThis.fetch
    let role = 'staff'
    const sessionCookies = new Map<string, Map<string, { pair: string; path: string }>>()
    const traffic: { path: string; status: number; body: unknown }[] = []
    // jsdom does not attach browser cookies or Origin to Node fetch. Only adapt transport;
    // preserve the production client method, CSRF header, body, signal, and actual WAS response.
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      expect(path.startsWith('/api/v1/')).toBe(true)
      const headers = new Headers(init?.headers)
      const actor = role
      const startCookie = cookies[actor] ?? ''
      const jar = sessionCookies.get(actor) ?? new Map([
        [startCookie.split('=')[0], { pair: startCookie, path: '/' }],
      ])
      sessionCookies.set(actor, jar)
      headers.set('Cookie', [...jar.values()].filter(c => path.startsWith(c.path)).map(c => c.pair).join('; '))
      if (init?.method === 'POST') headers.set('Origin', origin)
      const response = await realFetch(url + path, { ...init, headers })
      // Resuming a previously linked device rotates its session cookie.
      for (const cookie of response.headers.getSetCookie()) {
        const [pair, ...attributes] = cookie.split(';')
        const scope = attributes.find(a => a.trim().toLowerCase().startsWith('path='))?.trim().slice(5) || '/'
        jar.set(pair.split('=')[0], { pair, path: scope })
      }
      if (path.includes('/coach')) {
        expect(response.headers.get('cache-control')).toBe('no-store')
        if (init?.method === 'POST' && response.ok) expect(headers.get('X-CSRF-Token')).toBeTruthy()
        traffic.push({
          path,
          status: response.status,
          body: init?.body && JSON.parse(String(init.body)),
        })
      }
      return response
    })
    function mount(next: string, path: string, state?: unknown) {
      cleanup()
      clearCsrfToken()
      role = next
      renderApp(path, state)
    }
    function press(name: string | RegExp) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    const makeResult = (sessionId: string, id: string) => ({
      sessionId,
      attempt: {
        id,
        sessionId,
        ordinal: 1,
        practiceDurationMs: 1500,
        selfRating: null,
        analysisStatus: 'succeeded',
        analysisSummary: null,
        recordedAt: '2026-01-01T00:00:00Z',
      },
      word: {
        contentId: 'word',
        contentRevision: 1,
        practiceText: '나무 아래',
        pronunciationText: null,
      },
    })
    mount('child', PATHS.result, makeResult(ids.session0, ids.difference0))
    await screen.findByText('무')
    expect(screen.queryByText(/승인된 설명/)).toBeNull()
    expect(traffic.at(-1)?.status).toBe(200)
    mount('child', PATHS.result, makeResult(ids.session1, ids.difference1))
    await screen.findByText(/확인하기 어려워요/)
    expect(screen.queryByText('무')).toBeNull()
    expect(traffic.at(-1)?.status).toBe(404)
    mount('manager', PATHS.therapistReview)
    await screen.findByText('검토할 결과가 없습니다.')
    mount('staff', PATHS.therapistReview)
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(ids.difference0.slice(-8)) }))
    const form = (await screen.findAllByRole('checkbox'))[0].closest('form')!
    const review = within(form)
    const select = review.getByRole('combobox') as HTMLSelectElement
    fireEvent.change(select, { target: { value: select.options[1].value } })
    const evidence = review.getAllByRole('checkbox')[0]
    const caption = evidence.closest('label')!.textContent!.split(' · ')[0].trim()
    fireEvent.click(evidence)
    fireEvent.click(review.getByRole('button', { name: /검토 완료/ }))
    await screen.findByRole('button', { name: '공유 철회' })
    expect(traffic.find((x) => x.path.endsWith('/shares'))?.status).toBe(204)
    // The newest qualifying review is the second learner for this deterministic fixture.
    // Determine the selected account from the returned attempt UUID, not from ordering assumptions.
    const published = traffic.find((x) => x.path.endsWith('/shares'))!.body as { resultId: string }
    const parent = published.resultId === ids.difference0 ? 'parent' : 'other'
    mount(parent === 'parent' ? 'other' : 'parent', PATHS.parentResults)
    await screen.findByText('공유된 결과가 없습니다.')
    expect(screen.queryByText('무')).toBeNull()
    mount(parent, PATHS.parentFeedback)
    fireEvent.click(await screen.findByRole('link', { name: '공유된 연습 결과 보기' }))
    await screen.findByText('무')
    expect(screen.queryByText(caption, { exact: false })).toBeNull()
    press('이 음절에 대해 질문하기')
    expect(screen.queryByText(caption, { exact: false })).toBeNull()
    press('승인된 설명 확인')
    const log = screen.getByRole('list', { name: '대화 기록' })
    await within(log).findByText(caption, { exact: false })
    press('어떤 차이인가요?')
    await within(log).findByText('어떤 차이인가요?')
    expect(within(log).getAllByText(caption, { exact: false })).toHaveLength(2)
    const detail = traffic.find((x) => x.path.endsWith('/detail'))!
    const chat = traffic.find((x) => x.path.endsWith('/chat'))!
    expect(detail.status).toBe(200)
    expect(chat.status).toBe(200)
    expect(chat.body).toEqual({ ...(detail.body as object), question: '어떤 차이인가요?' })
    press('어떻게 도울 수 있나요?')
    await screen.findByText(/추가 설명을 표시할 수 없/)
    expect(within(log).queryByRole('listitem')).toBeNull()
    expect(screen.getByText('무')).toBeInTheDocument()
    mount('staff', PATHS.therapistReview)
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(published.resultId.slice(-8)) }))
    await screen.findByRole('button', { name: '공유 철회' })
    press('공유 철회')
    await screen.findByText('공유를 철회했습니다.')
    expect(traffic.find((x) => x.path.endsWith('/revoke'))).toMatchObject({
      status: 204,
      body: detail.body,
    })
    mount(parent, PATHS.parentResults)
    await screen.findByText('공유된 결과가 없습니다.')
    expect(screen.queryByText('무')).toBeNull()
    fireEvent.change(screen.getByLabelText('궁금한 낱말이나 발음'), {
      target: { value: '책을 읽다가 궁금했는데 목요일은 어떻게 읽어요?' },
    })
    press('발음 찾아보기')
    await screen.findByText(/\[모교일\]/)
    expect(screen.getAllByRole('link', { name: /한국어기초사전/ })[0].getAttribute('href')).toMatch(/^https:\/\/krdict\.korean\.go\.kr\//)
  },
  25000,
)
