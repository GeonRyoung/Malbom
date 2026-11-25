import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { HintBubble } from './HintBubble.tsx'

const steps = [
  { text: '입술을 꼭 붙여요' },
  { text: '입을 크게 “아” 벌려요' },
  { text: '혀 안쪽을 위로 올려요' },
]

function open(props: Partial<Parameters<typeof HintBubble>[0]> = {}) {
  const onClose = vi.fn()
  render(<HintBubble id="bubble" syllable="학" steps={steps} onClose={onClose} {...props} />)
  return { onClose, user: userEvent.setup() }
}

describe('설명 말풍선', () => {
  it('음절 이름과 첫 단계만 크게 보여 준다', () => {
    open()

    expect(screen.getByText('‘학’ 소리를 낼 때')).toBeInTheDocument()
    expect(screen.getByText('입술을 꼭 붙여요')).toBeInTheDocument()
    expect(screen.queryByText('입을 크게 “아” 벌려요')).not.toBeInTheDocument()
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '이전' })).toBeDisabled()
  })

  it('다음·이전으로 한 단계씩 넘긴다', async () => {
    const { user } = open()

    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByText('입을 크게 “아” 벌려요')).toBeInTheDocument()
    expect(screen.getByText('2 / 3')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByText('혀 안쪽을 위로 올려요')).toBeInTheDocument()
    // 마지막 단계에서는 더 넘길 곳이 없어서 "다음" 자리에 "닫기"가 나온다.
    expect(screen.queryByRole('button', { name: '다음' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '이전' }))
    expect(screen.getByText('입을 크게 “아” 벌려요')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다음' })).toBeInTheDocument()
  })

  it('마지막 단계의 "닫기"를 누르면 말풍선을 닫는다', async () => {
    const { onClose, user } = open()

    await user.click(screen.getByRole('button', { name: '다음' }))
    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    // 마지막 단계에서는 닫기가 하나만 보인다(위쪽 "설명 닫기"는 숨김).
    expect(screen.getAllByRole('button', { name: /닫기/ })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '설명 닫기' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '닫기' }))

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('단계가 하나뿐이어도 번호로 보여 주고, 그 단계에서 바로 닫을 수 있다', async () => {
    const { onClose, user } = open({ steps: [{ text: '입술을 꼭 붙여요' }] })

    expect(screen.getByText('1 / 1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '다음' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '닫기' }))

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('전체를 볼 때는 번호와 넘기기 없이 설명 한 줄만 보여 준다', () => {
    open({ syllable: null, steps: [{ text: '천천히 따라 해요' }] })

    expect(screen.getByText('이렇게 해요')).toBeInTheDocument()
    expect(screen.getByText('천천히 따라 해요')).toBeInTheDocument()
    expect(screen.queryByText('1 / 1')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '다음' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '이전' })).not.toBeInTheDocument()
    // 번호 "1"도 나오지 않는다.
    expect(screen.queryByText('1')).not.toBeInTheDocument()
  })

  it('전체를 볼 때도 설명이 여러 단계면 번호를 붙여 넘겨 볼 수 있다', async () => {
    const { user } = open({
      syllable: null,
      steps: [{ text: '먼저 입을 벌려요' }, { text: '그다음 입술을 모아요' }],
    })

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByText('그다음 입술을 모아요')).toBeInTheDocument()
  })

  it('보고 있는 음절을 바꾸면 이전 음절에서 넘겨 둔 단계가 아니라 첫 단계부터 보여 준다', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <HintBubble id="bubble" syllable="달" steps={steps} onClose={() => {}} />,
    )

    await user.click(screen.getByRole('button', { name: '다음' }))
    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByText('3 / 3')).toBeInTheDocument()

    rerender(
      <HintBubble
        id="bubble"
        syllable="리"
        steps={[
          { text: '혀끝을 윗니 뒤에 톡 대요' },
          { text: '입을 크게 “아” 벌려요' },
          { text: '끝까지 또박또박 말해요' },
        ]}
        onClose={() => {}}
      />,
    )

    expect(screen.getByText('‘리’ 소리를 낼 때')).toBeInTheDocument()
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    expect(screen.getByText('혀끝을 윗니 뒤에 톡 대요')).toBeInTheDocument()
  })

  it('같은 음절에서 설명 글만 다시 들어와도 보던 단계를 유지한다', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <HintBubble id="bubble" syllable="달" steps={steps} onClose={() => {}} />,
    )

    await user.click(screen.getByRole('button', { name: '다음' }))
    rerender(<HintBubble id="bubble" syllable="달" steps={[...steps]} onClose={() => {}} />)

    expect(screen.getByText('2 / 3')).toBeInTheDocument()
  })

  it('마지막 단계가 아닐 때는 위쪽 "닫기"로 닫을 수 있다', async () => {
    const { onClose, user } = open()

    await user.click(screen.getByRole('button', { name: '설명 닫기' }))

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('말봄이가 말하는 것처럼 말풍선 옆에 함께 나오고, 그림은 장식이라 읽지 않는다', () => {
    const { container } = render(
      <HintBubble id="bubble" syllable="학" steps={steps} onClose={() => {}} />,
    )

    const mascot = container.querySelector('.khint__mascot img')
    expect(mascot).not.toBeNull()
    expect(mascot).toHaveAttribute('alt', '')
    // 말풍선(role=note)은 말봄이와 같은 묶음 안에 있다.
    expect(container.querySelector('.khint')?.contains(screen.getByRole('note'))).toBe(true)
  })

  it('청각장애 아동이 쓰는 화면이라 소리로 읽어 주는 버튼은 없다', () => {
    open()

    expect(screen.queryByRole('button', { name: /듣기/ })).not.toBeInTheDocument()
  })
})
