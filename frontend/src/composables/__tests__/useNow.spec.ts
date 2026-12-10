import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useNow } from '../useNow'

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-10T10:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('updates on the interval and stops when its scope is disposed', () => {
    const scope = effectScope()
    const now = scope.run(() => useNow(30_000))!

    expect(now.value.toISOString()).toBe('2026-04-10T10:00:00.000Z')

    vi.advanceTimersByTime(30_000)
    expect(now.value.toISOString()).toBe('2026-04-10T10:00:30.000Z')

    scope.stop()
    vi.advanceTimersByTime(60_000)
    expect(now.value.toISOString()).toBe('2026-04-10T10:00:30.000Z')
  })
})
