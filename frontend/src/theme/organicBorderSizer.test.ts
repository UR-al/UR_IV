import { describe, expect, it } from 'vitest'
import { BORDER_SETTLE_MS, borderSizeFromHost, createSettledSizer, type BorderSize } from './organicBorderSizer'

/** 프레임·타이머를 손으로 돌리는 가짜 시계. */
function harness(initial: BorderSize | null, settleMs = BORDER_SETTLE_MS) {
  let current: BorderSize | null = initial
  let now = 0
  const frames: Array<() => void> = []
  const timers = new Map<number, { at: number; cb: () => void }>()
  let nextTimer = 1
  let reads = 0
  const commits: BorderSize[] = []
  const sizer = createSettledSizer(
    () => { reads++; return current },
    (s) => commits.push(s),
    {
      settleMs,
      requestFrame: (cb) => { frames.push(cb); return frames.length },
      cancelFrame: () => { frames.length = 0 },
      setTimer: (cb, ms) => { const id = nextTimer++; timers.set(id, { at: now + ms, cb }); return id },
      clearTimer: (id) => { timers.delete(id as number) },
    },
  )
  return {
    sizer,
    commits,
    get reads() { return reads },
    set(size: BorderSize | null) { current = size },
    /** 한 프레임(16.7 ms) 진행: 대기 중인 rAF 를 돌리고 만료된 타이머를 부른다. */
    frame() {
      now += 1000 / 60
      const due = frames.splice(0)
      due.forEach((cb) => cb())
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.cb() }
    },
    pendingFrames: () => frames.length,
  }
}

describe('borderSizeFromHost', () => {
  it('adds the outside/inside delta and never goes below 40', () => {
    expect(borderSizeFromHost(476, 225, 'outside')).toEqual({ w: 480, h: 229 })
    expect(borderSizeFromHost(600, 400, 'inside')).toEqual({ w: 598, h: 398 })
    expect(borderSizeFromHost(10, 12, 'outside')).toEqual({ w: 40, h: 40 })
  })

  it('treats a zero-size host (display:none, detached keep-alive view) as hidden', () => {
    expect(borderSizeFromHost(0, 0, 'outside')).toBeNull()
  })
})

describe('createSettledSizer', () => {
  it('commits the first measurement immediately on flush', () => {
    const h = harness({ w: 480, h: 229 })
    h.sizer.flush()
    expect(h.commits).toEqual([{ w: 480, h: 229 }])
  })

  it('coalesces several notifications in one frame into a single read', () => {
    const h = harness({ w: 480, h: 229 })
    h.sizer.flush()
    const before = h.reads
    h.sizer.notify(); h.sizer.notify(); h.sizer.notify()
    expect(h.pendingFrames()).toBe(1)
    h.frame()
    expect(h.reads - before).toBe(1)
  })

  it('does not regenerate while a size is still changing, then settles exactly once at the final size', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    // 레일 폭 전환처럼 10 프레임 동안 계속 커진다
    for (let i = 1; i <= 10; i++) {
      h.set({ w: 400 + i * 5, h: 229 })
      h.sizer.notify()
      h.frame()
    }
    expect(h.commits).toHaveLength(1) // 아직 첫 크기만
    // 조용해진 뒤 settleMs 가 지나면 한 번
    for (let i = 0; i < Math.ceil(BORDER_SETTLE_MS / 16) + 2; i++) h.frame()
    expect(h.commits).toEqual([{ w: 400, h: 229 }, { w: 450, h: 229 }])
  })

  it('settles within a few frames of the motion stopping (no late isolated pop after a collapse)', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    // 접기 애니메이션 0.2 s = 12 프레임 동안 매 프레임 바뀐다
    for (let i = 1; i <= 12; i++) {
      h.set({ w: 400 - i * 10, h: 229 })
      h.sizer.notify()
      h.frame()
    }
    expect(h.commits).toHaveLength(1)
    let framesAfterStop = 0
    while (h.commits.length < 2 && framesAfterStop < 30) { h.frame(); framesAfterStop++ }
    expect(h.commits[1]).toEqual({ w: 280, h: 229 })
    expect(framesAfterStop).toBeLessThanOrEqual(4)
  })

  it('cancels the pending regeneration if the size returns to the committed one', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    h.set({ w: 420, h: 229 }); h.sizer.notify(); h.frame()
    h.set({ w: 400, h: 229 }); h.sizer.notify(); h.frame()
    for (let i = 0; i < 20; i++) h.frame()
    expect(h.commits).toHaveLength(1)
  })

  it('ignores hidden (zero) sizes and commits right away when the host shows again', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    h.set(null); h.sizer.notify(); h.frame()
    expect(h.commits).toHaveLength(1) // 40×40 같은 가짜 크기로 다시 만들지 않는다
    // 숨김 → 보임은 프레임을 기다리지 않고 그 자리에서 맞춘다
    h.set({ w: 500, h: 229 })
    h.sizer.notify()
    expect(h.commits).toEqual([{ w: 400, h: 229 }, { w: 500, h: 229 }])
  })

  it('does not commit an unchanged size after being re-attached (keep-alive re-entry)', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    h.set(null); h.sizer.notify(); h.frame()
    h.set({ w: 400, h: 229 }); h.sizer.notify()
    expect(h.commits).toHaveLength(1)
  })

  it('stops reacting after dispose', () => {
    const h = harness({ w: 400, h: 229 })
    h.sizer.flush()
    h.set({ w: 420, h: 229 }); h.sizer.notify()
    h.sizer.dispose()
    for (let i = 0; i < 20; i++) h.frame()
    h.sizer.notify(); h.frame()
    expect(h.commits).toHaveLength(1)
  })
})
