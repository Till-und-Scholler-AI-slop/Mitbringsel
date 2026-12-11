import { describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import { deferred } from '@/test/helpers'

import { useAsyncAction } from '../useAsyncAction'

// The composable needs a component to find the i18n instance.
function setup() {
  let state!: ReturnType<typeof useAsyncAction>
  const Probe = defineComponent({
    setup() {
      state = useAsyncAction()
      return () => null
    },
  })
  mount(Probe, { global: { plugins: [createAppI18n(['en'], null)] } })
  return state
}

describe('useAsyncAction', () => {
  it('is busy while the action runs and not busy afterwards', async () => {
    const { busy, run } = setup()
    const pending = deferred<void>()

    expect(busy.value).toBe(false)
    const promise = run(() => pending.promise)
    expect(busy.value).toBe(true)

    pending.resolve()
    await promise
    expect(busy.value).toBe(false)
  })

  it('clears busy even when the action fails', async () => {
    const { busy, run } = setup()
    const pending = deferred<void>()

    const promise = run(() => pending.promise)
    expect(busy.value).toBe(true)

    pending.reject(new ApiError('FORBIDDEN', 403))
    await promise
    expect(busy.value).toBe(false)
  })

  it('returns true and leaves errorCode null on success', async () => {
    const { errorCode, run } = setup()

    const ok = await run(async () => {})

    expect(ok).toBe(true)
    expect(errorCode.value).toBeNull()
  })

  it('returns false and records the code on ApiError', async () => {
    const { errorCode, errorMessage, run } = setup()

    const ok = await run(async () => {
      throw new ApiError('FORBIDDEN', 403)
    })

    expect(ok).toBe(false)
    expect(errorCode.value).toBe('FORBIDDEN')
    expect(errorMessage.value).toBe('You are not allowed to do this.')
  })

  it('returns false and records UNKNOWN for non-ApiError failures', async () => {
    const { errorCode, run } = setup()

    const ok = await run(async () => {
      throw new Error('boom')
    })

    expect(ok).toBe(false)
    expect(errorCode.value).toBe(ERROR_CODE_UNKNOWN)
  })

  it('clears errorCode at the start of a second run', async () => {
    const { errorCode, run } = setup()

    await run(async () => {
      throw new ApiError('FORBIDDEN', 403)
    })
    expect(errorCode.value).toBe('FORBIDDEN')

    const pending = deferred<void>()
    const second = run(() => pending.promise)
    expect(errorCode.value).toBeNull()

    pending.resolve()
    await second
    expect(errorCode.value).toBeNull()
  })
})
