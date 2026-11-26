import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router'

/**
 * 화면을 처음 열 때 코드를 내려받도록 나눕니다(화면 단위 지연 로딩).
 * 로그인처럼 모두가 거치는 진입 화면과 공통 틀은 곧바로 불러오고, 연습·계정·역할별 화면은 들어갈 때 불러옵니다.
 * 연습 화면이 쓰는 기기 내 인식 코드와 입모양 가이드가 로그인·가입 화면의 첫 로딩에 실리지 않게 하려는 것입니다.
 */
export function lazyPage<Module extends object, Name extends keyof Module>(
  load: () => Promise<Module>,
  name: Name,
): Pick<RouteObject, 'lazy'> {
  return { lazy: async () => ({ Component: (await load())[name] as ComponentType }) }
}
