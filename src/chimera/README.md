# chimera — 입모양 가이드 엔진 연동

CHIMERA(Rust로 작성된 조음 기반 음성 합성 엔진)를 WebAssembly로 불러와, 한국어 문장을 **음소 구간(`phones`)과 30fps 입모양 프레임(`frames`)** 으로 바꿔 주는 모듈입니다.
오디오를 만들지 않고 입 안 단면·정면 도형만 계산하며, 모든 처리는 브라우저 안에서 끝납니다(서버·GPU 불필요).

## 구성

| 위치                                              | 역할                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| `public/chimera/chimera.wasm`                     | 엔진 바이너리 (한국어 발화 계획 `planKoreanSpeech` 포함)                   |
| `public/chimera/LICENSE`                          | 엔진 MIT 라이선스 (Copyright (c) 2026 Jameson Hodge)                       |
| `public/chimera/korean-*.{md,json}`               | 한국어 길이 예측 모델 설명과 출처(provenance). **wasm과 함께 반드시 보관** |
| `src/chimera/lesson.worker.ts`                    | wasm 로드 → 발화 계획 → 엔진 렌더 → 프레임 추출을 수행하는 웹 워커         |
| `src/chimera/wire.ts`                             | 제스처를 엔진의 272바이트 이진 레코드로 쓰는 직렬화 (레이아웃 버전 1)      |
| `src/chimera/types.ts`                            | 엔진 JSON 타입 (`Gesture`, `ControlKey`, `Vec`)                            |
| `src/chimera/lesson.ts`                           | UI용 타입(`Lesson`, `Phone`, `MouthFrame`)과 시간 조회 도우미              |
| `src/chimera/useLesson.ts`                        | 워커를 감싼 React 훅                                                       |
| `src/chimera/syllables.ts`                        | 음소를 음절 단위로 묶고 컷별 동작 안내 문구를 만드는 로직                  |
| `src/chimera/MouthFigure.tsx`                     | `MouthFrame`을 canvas로 그리는 컴포넌트 (정면/측면)                        |
| `src/chimera/ViewSwitch.tsx`                      | 정면/측면 전환 버튼                                                        |
| `src/chimera/ArticulationGuide.tsx` · `guide.css` | 음절당 3컷 가이드 화면                                                     |

## 데이터 흐름

```text
텍스트 ──▶ useLesson ──postMessage──▶ lesson.worker
                                         │ 1. chimera.wasm 로드, 레이아웃 버전·레코드 크기 확인
                                         │ 2. planKoreanSpeech  → { gestures, segments, end }
                                         │ 3. engine_schedule / engine_render (1/30초 블록)
                                         │ 4. engine_telemetry에서 조음기 17개 값 → 'frame' 호출
                                         ▼
                                  Lesson { fps, frames[], phones[] }
                                         │
              syllableRows() ◀───────────┤───────────▶ frameAt(lesson, t) ──▶ MouthFigure
```

## 사용법

```tsx
import { useLesson } from './chimera/useLesson'
import { frameAt, focusTime } from './chimera/lesson'
import { MouthFigure } from './chimera/MouthFigure'

function Example() {
  const { lesson, failure, retry } = useLesson('안녕하세요')
  if (failure) return <button onClick={retry}>다시 시도</button>
  if (!lesson) return <p>준비 중…</p>
  const phone = lesson.phones[0]
  return <MouthFigure frame={frameAt(lesson, focusTime(phone))} view="front" label="정면 입모양" />
}
```

- `useLesson(text, stills = true)` — `stills`를 `false`로 하면 프레임 렌더를 건너뛰고 `phones`만 빠르게 돌려줍니다(`frames`는 빈 배열). 텍스트나 `stills`가 바뀌면 워커를 새로 띄웁니다.
- `frameAt(lesson, seconds)` — 시각에 해당하는 프레임. 범위를 넘으면 마지막 프레임.
- `landmarkPhones(phones)` — 음절의 대표 3컷(처음·중간·끝) 선정. 음소가 3개 미만이면 시간 비율로 나눕니다.
- `syllableRows(phones, text, pronunciation)` — 음절별 `{ original, sound, cuts }`. `sound`는 발음 변환 결과(`pronunciation`)가 글자 수와 맞으면 그것을, 아니면 음소로 조합한 글자를 씁니다.
- `MouthFigure` — `view: 'front' | 'side'`, `annotated`(측면에서 입천장·혀·윗니·입술 표시).

## 제약과 실패 처리

- **한글 전용**: 영어·혼합 입력·IPA는 이 경로의 대상이 아닙니다. 한글이 없거나 `segments`가 비면 `unsupported utterance`로 실패합니다.
- **길이 제한**: 제스처가 4000개를 넘으면 실패합니다. 엔진 계획기는 128어절 초과 입력에 일반 계획으로 대체됩니다.
- **버전 불일치**: `chimera_layout_version()`이 `LAYOUT_VERSION`(1)과, `chimera_gesture_record_size()`가 `GESTURE_RECORD`(272)와 다르면 `incompatible gesture format`으로 중단합니다.
- 워커는 오류 내용을 구분하지 않고 `{ error: true }`만 보내며, 훅은 이를 `failure`로 노출합니다.
- 목소리 설정은 현재 고정입니다(`body = { female: 0, child: 0 }`, `f0: 125`, `rate: 1`, 샘플레이트 44.1kHz). 입모양 형태가 달라져야 하면 `lesson.worker.ts` 상단 상수를 수정합니다.

## wasm 교체 시 주의

1. 새 `chimera.wasm`의 `chimera_layout_version`이 바뀌었다면 `wire.ts`의 `LAYOUT_VERSION`·`GESTURE_RECORD`·`CONTROL_KEYS` 순서를 엔진(`crates/chimera-wasm/src/lib.rs`)과 맞춥니다.
2. `public/chimera/`의 `LICENSE`, `korean-phrasing.md`, `korean-duration.provenance.json`을 같이 갱신합니다.
3. 워커가 `fetch`로 불러오므로 파일명·경로(`BASE_URL + 'chimera/chimera.wasm'`)를 바꾸면 워커도 고쳐야 합니다.

## 라이선스와 출처

- 엔진: **MIT** — `public/chimera/LICENSE`의 고지를 유지합니다.
- 한국어 길이 예측 모델·연결어 목록은 **Zeroth-Korean**(Lucas Jo / Atlas Guide Inc., Wonkyum Lee / Gridspace Inc., [OpenSLR 40](https://www.openslr.org/resources/40/about.html), **CC BY 4.0**)에서 파생되었습니다. 출처 표기를 유지하고 `korean-duration.provenance.json`을 산출물과 함께 둡니다.
- 파생 산출물이 자동으로 MIT인 것은 아닙니다. 외부 배포·재라이선스 전에 `korean-phrasing.md`의 "Data, provenance and upstream policy" 절을 확인하세요.
- 앱 화면(예: 정보·오픈소스 고지)에 CC BY 4.0 출처가 노출되는지는 별도로 점검이 필요합니다.
