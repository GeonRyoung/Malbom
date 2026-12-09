import { useState } from 'react'
import alertIcon from '../assets/icons/alert.svg'
import pauseIcon from '../assets/icons/pause.svg'
import { Button } from '../components/Button.tsx'
import { Card } from '../components/Card.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { EmptyState } from '../components/EmptyState.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { Mascot } from '../components/Mascot.tsx'
import { Modal } from '../components/Modal.tsx'
import { ProgressRing } from '../components/ProgressRing.tsx'
import { RevealCover } from '../components/RevealCover.tsx'
import { SegmentedToggle } from '../components/SegmentedToggle.tsx'
import { SkeletonCards, SkeletonList } from '../components/Skeleton.tsx'
import { LoadingState, Spinner } from '../components/Spinner.tsx'
import { Sticker, type StickerKind, type StickerSize } from '../components/Sticker.tsx'
import { StepList } from '../components/StepList.tsx'
import { TextField } from '../components/TextField.tsx'
import './ComponentGalleryPage.css'

type View = 'front' | 'side'

const kidColors = [
  'pink',
  'pink-dark',
  'pink-light',
  'yellow',
  'yellow-light',
  'orange',
  'sky',
  'sky-light',
  'mint',
  'mint-light',
  'coral',
  'coral-light',
  'purple',
  'bg',
  'surface',
  'subtle',
  'ink',
  'ink-sub',
  'border',
]
const stickerKinds: StickerKind[] = ['star', 'heart', 'sun', 'leaf', 'empty']
const stickerSizes: StickerSize[] = ['XS', 'S', 'M', 'XL']

/**
 * 공통 컴포넌트를 한 화면에서 확인하는 개발용 페이지입니다(/dev/components).
 * 개발 서버에서만 라우터에 등록되고 운영 빌드에는 포함되지 않습니다.
 */
export function ComponentGalleryPage() {
  const [view, setView] = useState<View>('front')
  const [modalOpen, setModalOpen] = useState(false)
  const [progress, setProgress] = useState(62)

  return (
    <div className="gallery">
      <h1>공통 컴포넌트</h1>

      <section>
        <h2>Button</h2>
        <div className="gallery__row">
          <Button>primary</Button>
          <Button variant="secondary">secondary</Button>
          <Button variant="danger">danger</Button>
          <Button disabled>disabled</Button>
        </div>
      </section>

      <section>
        <h2>TextField</h2>
        <div className="gallery__row gallery__row--fields">
          <TextField label="기본" placeholder="입력해 주세요" />
          <TextField label="입력됨" defaultValue="example@email.com" />
          <TextField label="오류" defaultValue="잘못된 값" error="형식을 확인해 주세요." />
          <TextField label="비밀번호" type="password" defaultValue="secret1234" />
          <TextField label="안내 문구" helper="인증 메일이 이 주소로 전송돼요." />
        </div>
      </section>

      <section>
        <h2>Checkbox</h2>
        <div className="gallery__row gallery__row--fields">
          <Checkbox label="선택 안 됨" />
          <Checkbox label="선택됨" defaultChecked />
          <Checkbox label="필수 + 보기 링크" required detailHref="https://example.com" />
        </div>
      </section>

      <section>
        <h2>SegmentedToggle</h2>
        <SegmentedToggle
          label="입모양 보기 방향"
          value={view}
          onChange={setView}
          options={[
            { value: 'front', label: '정면' },
            { value: 'side', label: '측면 단면' },
          ]}
        />
        <p>선택: {view}</p>
      </section>

      <section>
        <h2>Card</h2>
        <div className="gallery__row">
          <Card radius="sm" padding="18px">
            sm · 20
          </Card>
          <Card radius="md" padding="18px">
            md · 24
          </Card>
          <Card radius="lg">lg · 28</Card>
          <Card radius="xl" padding="36px 40px">
            xl · 32
          </Card>
          <Card radius="sm" variant="subtle" padding="18px">
            subtle · 20
          </Card>
        </div>
      </section>

      <section>
        <h2>Modal</h2>
        <Button onClick={() => setModalOpen(true)}>연습 중단 확인 열기</Button>
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          icon={alertIcon}
          title="연습을 중단할까요?"
          description="지금까지 녹음한 소리는 분석되지 않고, 연습 기록에도 저장되지 않아요."
          actions={
            <>
              <Button fullWidth onClick={() => setModalOpen(false)}>
                계속 연습하기
              </Button>
              <Button variant="danger" fullWidth onClick={() => setModalOpen(false)}>
                중단하고 나가기
              </Button>
            </>
          }
        />
      </section>

      <section>
        <h2>로딩</h2>
        <div className="gallery__row gallery__row--center">
          <Spinner />
          <LoadingState message="불러오는 중…" />
          <ProgressRing value={progress} label="음성 분석 진행률" />
          <input
            type="range"
            min={0}
            max={100}
            value={progress}
            onChange={(event) => setProgress(Number(event.target.value))}
            aria-label="진행률 조절"
          />
        </div>
        <div className="gallery__steps">
          <StepList
            steps={[
              { label: '소리를 음소 단위로 인식', status: 'done' },
              { label: '정답 발음과 정렬 · 음소별 판정', status: 'done' },
              { label: '피치 · 세기 · 모음 · 입모양 분석', status: 'active' },
              { label: '피드백 카드 만들기', status: 'pending' },
            ]}
          />
        </div>
        <div
          className="gallery__row"
          style={{ flexDirection: 'column', width: '100%', maxWidth: 343 }}
        >
          <SkeletonCards />
          <SkeletonList rows={3} />
        </div>
      </section>

      <section>
        <h2>EmptyState</h2>
        <Card radius="xl" padding="0">
          <EmptyState
            icon={pauseIcon}
            title="아직 연습 기록이 없어요"
            description="단어를 하나 골라 연습하면 이곳에 기록이 쌓여요."
            actions={<Button fullWidth>단어 고르러 가기</Button>}
          />
        </Card>
      </section>
      <section>
        <h2>ErrorState</h2>
        <div className="gallery__row gallery__row--fields">
          <div>
            <h3>inline · 입력창 아래</h3>
            <TextField label="새 비밀번호 확인" type="password" error="두 비밀번호가 서로 달라요" />
          </div>
        </div>
        <div className="gallery__stack">
          <h3>banner · 화면 위쪽</h3>
          <ErrorState
            type="banner"
            title="이메일 또는 비밀번호가 맞지 않아요"
            description="입력한 내용을 다시 확인해 주세요."
            action={<button type="button">비밀번호 찾기</button>}
          />
          <ErrorState
            type="banner"
            title="인터넷 연결이 불안정해요"
            description="연결되면 자동으로 다시 시도해요."
          />
        </div>
        <div className="gallery__row gallery__row--center">
          <ErrorState
            type="block"
            title="소리를 분석하지 못했어요"
            description="네트워크가 끊겼거나 서버가 바쁠 수 있어요. 녹음은 저장되지 않았으니 다시 녹음해 주세요."
            actions={
              <>
                <Button>다시 시도</Button>
                <Button variant="secondary">돌아가기</Button>
              </>
            }
          />
        </div>
      </section>

      <section>
        <h2>아이용 UI 키트</h2>
        <div className="gallery__kid">
          <div className="gallery__row">
            <Mascot mood="happy" />
            <Mascot mood="think" />
            <Mascot mood="cheer" />
            <Mascot mood="oops" />
          </div>
          <div className="gallery__swatches">
            {kidColors.map((name) => (
              <div className="gallery__swatch" key={name}>
                <i style={{ background: `var(--kid-${name})` }} />
                {name}
              </div>
            ))}
          </div>
          <div className="gallery__kid-type">
            <p>국물 앞 마음</p>
            <p>서아야, 안녕!</p>
            <p>오늘은 3가지만 해 보자</p>
            <p>스티커를 받았어요</p>
            <p>끝까지 하면 칭찬 스티커를 받아요. 틀려도 괜찮아요.</p>
          </div>
          <div className="gallery__stickers">
            {stickerKinds.flatMap((kind) =>
              stickerSizes.map((size) => <Sticker key={kind + size} kind={kind} size={size} />),
            )}
          </div>
          <RevealCover />
        </div>
      </section>
    </div>
  )
}
