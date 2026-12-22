import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { useDelayedAnnouncement } from '../useDelayedAnnouncement'

describe('useDelayedAnnouncement', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('says the text of that moment once, 1 s after the last change', () => {
    let count = 1
    const text = vi.fn(() => `${count} chosen`)
    const { announced, announce } = useDelayedAnnouncement(text)

    announce()
    vi.advanceTimersByTime(900)
    count = 2
    announce()
    vi.advanceTimersByTime(900)
    expect(announced.value).toBe('')

    count = 3
    vi.advanceTimersByTime(100)
    expect(announced.value).toBe('3 chosen')
    expect(text).toHaveBeenCalledTimes(1)
  })

  it('empties the text first, so the same one is said again', () => {
    const { announced, announce } = useDelayedAnnouncement(() => 'same')
    announce()
    vi.advanceTimersByTime(1000)
    announce()
    expect(announced.value).toBe('')
    vi.advanceTimersByTime(1000)
    expect(announced.value).toBe('same')
  })

  it('says nothing after clear() or when the component is gone', () => {
    const text = vi.fn(() => 'late')
    const scope = effectScope()
    const { announced, announce, clear } = scope.run(() => useDelayedAnnouncement(text))!
    announce()
    clear()
    vi.advanceTimersByTime(1000)
    expect(announced.value).toBe('')

    announce()
    scope.stop()
    vi.advanceTimersByTime(1000)
    expect(text).not.toHaveBeenCalled()
  })
})
