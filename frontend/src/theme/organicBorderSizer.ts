/**
 * 손그림 유기 테두리(OrganicThemeBorder) 의 크기 추적 — 언제 경로를 다시 만들지 정한다 (순수 로직).
 *
 * 경로는 크기에 따라 마디 수가 바뀌어 잡음 무늬가 통째로 달라진다. 크기가 바뀌는 매 프레임마다
 * 다시 만들면(레일 폭 전환·창 크기 끌기) 테두리가 프레임마다 다른 모양으로 떨리고 스크립트 시간도 든다.
 *
 * 규칙
 * - 보이는 동안의 관찰 통지는 프레임당 한 번으로 모은다(notify → requestAnimationFrame).
 * - 처음 보이는 크기(마운트 직후, 숨김 → 보임, keep-alive 재부착)는 통지 즉시 확정한다.
 * - 보이는 동안 크기가 바뀌면 `settleMs` 동안 더 안 바뀔 때 한 번만 확정한다. 그 사이엔 마지막 모양을
 *   늘려 쓴다(SVG preserveAspectRatio="none") — 끝나면 정확한 크기로 다시 그려진다.
 * - 크기 0 (display:none·분리된 DOM)은 '숨김'으로 보고 확정하지 않는다(예전엔 40×40 으로 다시 만들었다).
 */

export interface BorderSize {
  w: number
  h: number
}

/**
 * 마지막 변화 뒤 이만큼 조용하면 확정한다. 60 Hz 연속 변화(프레임 간격 16.7 ms)는 계속 미뤄지고,
 * 움직임이 멎은 뒤 약 3 프레임 안에 정확한 모양으로 바뀐다 — 길면(예전 120 ms) 접기 애니메이션이
 * 끝나고 한참 뒤에 테두리가 혼자 '툭' 바뀌어 보였다.
 */
export const BORDER_SETTLE_MS = 50

export interface SettledSizerOptions {
  settleMs?: number
  requestFrame?: (cb: () => void) => number
  cancelFrame?: (id: number) => void
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
}

export interface SettledSizer {
  /** ResizeObserver 등에서 부른다 — 다음 프레임에 한 번 읽는다. */
  notify(): void
  /** 지금 바로 읽어 확정한다(마운트 직후). 숨김이면 아무것도 안 한다. */
  flush(): void
  dispose(): void
  readonly committed: BorderSize | null
}

/**
 * 호스트 레이아웃 크기 → 테두리 SVG 크기. transform(무대 전환의 scale 등)은 레이아웃 크기에
 * 안 들어가므로 offsetWidth/offsetHeight 를 넘긴다 — getBoundingClientRect 를 쓰면 등장 애니메이션
 * 도중의 축소된 크기로 경로를 만들었다.
 */
export function borderSizeFromHost(width: number, height: number, insetMode: 'outside' | 'inside'): BorderSize | null {
  if (!(width > 0) && !(height > 0)) return null
  const delta = insetMode === 'inside' ? -2 : 4
  return { w: Math.max(40, Math.round(width + delta)), h: Math.max(40, Math.round(height + delta)) }
}

function sameSize(a: BorderSize | null, b: BorderSize | null): boolean {
  return !!a && !!b && a.w === b.w && a.h === b.h
}

export function createSettledSizer(
  read: () => BorderSize | null,
  commit: (size: BorderSize) => void,
  options: SettledSizerOptions = {},
): SettledSizer {
  const settleMs = options.settleMs ?? BORDER_SETTLE_MS
  const requestFrame = options.requestFrame
    ?? ((cb: () => void) => (typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => cb())
      : (setTimeout(cb, 16) as unknown as number)))
  const cancelFrame = options.cancelFrame
    ?? ((id: number) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)))
  const setTimer = options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>))

  let committed: BorderSize | null = null
  let hidden = true
  let frame: number | null = null
  let timer: unknown = null
  let disposed = false

  function clearSettle() {
    if (timer != null) {
      clearTimer(timer)
      timer = null
    }
  }

  function apply(size: BorderSize) {
    clearSettle()
    hidden = false
    if (sameSize(size, committed)) return
    committed = size
    commit(size)
  }

  function settle() {
    timer = null
    if (disposed) return
    const latest = read()
    if (!latest) {
      hidden = true
      return
    }
    apply(latest)
  }

  function evaluate() {
    if (disposed) return
    const size = read()
    if (!size) {
      hidden = true
      clearSettle()
      return
    }
    if (hidden || !committed) {
      apply(size)
      return
    }
    if (sameSize(size, committed)) {
      clearSettle()
      return
    }
    // 아직 움직이는 중 — 조용해질 때까지 미룬다(새 통지마다 다시 센다).
    clearSettle()
    timer = setTimer(settle, settleMs)
  }

  return {
    notify() {
      if (disposed) return
      // 숨김 → 보임(keep-alive 재부착 포함)은 이 프레임 페인트 전에 바로 맞춘다 — 한 프레임이라도
      // 옛 크기로 늘어난 모양이 보이지 않게. 보이는 동안의 변화만 프레임 단위로 모은다.
      if (hidden || !committed) {
        if (frame != null) {
          cancelFrame(frame)
          frame = null
        }
        evaluate()
        return
      }
      if (frame != null) return
      frame = requestFrame(() => {
        frame = null
        evaluate()
      })
    },
    flush() {
      if (disposed) return
      if (frame != null) {
        cancelFrame(frame)
        frame = null
      }
      const size = read()
      if (size) apply(size)
      else hidden = true
    },
    dispose() {
      disposed = true
      if (frame != null) cancelFrame(frame)
      frame = null
      clearSettle()
    },
    get committed() {
      return committed
    },
  }
}
