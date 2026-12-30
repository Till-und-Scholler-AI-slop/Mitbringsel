import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'

import { deferred } from '@/test/helpers'
import { stubWakeLock } from '@/test/wakeLock'

import { canKeepScreenOn, useWakeLock } from '../useWakeLock'

let browser: ReturnType<typeof stubWakeLock>
let stop = () => {}

beforeEach(() => {
  browser = stubWakeLock()
})

afterEach(() => {
  stop()
  browser.restore()
})

async function start(on: boolean) {
  const wanted = ref(on)
  const scope = effectScope()
  stop = () => scope.stop()
  const { refused } = scope.run(() => useWakeLock(wanted))!
  await flushPromises()
  return { wanted, refused }
}

const tap = (type = 'click') => document.dispatchEvent(new Event(type))

describe('canKeepScreenOn', () => {
  it('is false in a browser without the API', () => {
    expect(canKeepScreenOn()).toBe(true)
    browser.restore()
    expect(canKeepScreenOn()).toBe(false)
  })
})

describe('useWakeLock', () => {
  it('keeps the screen on while it is wanted', async () => {
    const { wanted, refused } = await start(false)
    expect(browser.request).not.toHaveBeenCalled()

    wanted.value = true
    await flushPromises()
    expect(browser.held()).toBe(1)
    expect(refused.value).toBe(false)

    wanted.value = false
    await flushPromises()
    expect(browser.held()).toBe(0)
  })

  it('starts at once if it is wanted from the beginning', async () => {
    await start(true)

    expect(browser.held()).toBe(1)
  })

  it('asks again when the page comes back', async () => {
    const { refused } = await start(true)

    browser.hide()
    await flushPromises()
    expect(browser.held()).toBe(0)
    expect(refused.value).toBe(false)

    browser.show()
    await flushPromises()
    expect(browser.held()).toBe(1)
  })

  it('does not ask on return once it was switched off', async () => {
    const { wanted } = await start(true)
    browser.hide()
    wanted.value = false
    await flushPromises()

    browser.show()
    await flushPromises()

    expect(browser.request).toHaveBeenCalledTimes(1)
  })

  it('waits for the page to show if it starts hidden', async () => {
    browser.hide()
    const { refused } = await start(true)
    expect(browser.request).not.toHaveBeenCalled()
    expect(refused.value).toBe(false)

    browser.show()
    await flushPromises()
    expect(browser.held()).toBe(1)
  })

  it('gives the lock back when its scope ends, and stays quiet', async () => {
    await start(true)

    stop()
    expect(browser.held()).toBe(0)

    browser.hide()
    browser.show()
    tap()
    await flushPromises()
    expect(browser.request).toHaveBeenCalledTimes(1)
  })

  it.each(['click', 'touchend', 'keydown'])(
    'says that the browser refused, and tries again on %s',
    async (type) => {
      browser.refuse()
      const { refused } = await start(true)
      expect(refused.value).toBe(true)

      tap(type)
      await flushPromises()
      expect(refused.value).toBe(true)

      browser.allow()
      tap(type)
      await flushPromises()
      expect(refused.value).toBe(false)
      expect(browser.held()).toBe(1)
    },
  )

  it('no longer says so once it is switched off', async () => {
    browser.refuse()
    const { wanted, refused } = await start(true)

    wanted.value = false
    await flushPromises()

    expect(refused.value).toBe(false)
  })

  it('says so when the browser takes the lock from a page one sees', async () => {
    const { refused } = await start(true)

    browser.last().loseIt()
    expect(refused.value).toBe(true)

    tap()
    await flushPromises()
    expect(refused.value).toBe(false)
    expect(browser.held()).toBe(1)
  })

  it('asks only once for one tap, and not while it has the lock', async () => {
    browser.refuse()
    await start(true)
    browser.allow()

    tap('touchend')
    tap('click')
    await flushPromises()
    tap()
    await flushPromises()

    expect(browser.request).toHaveBeenCalledTimes(2)
    expect(browser.held()).toBe(1)
  })

  describe('while the answer is still to come', () => {
    it.each([
      ['switched off', (wanted: { value: boolean }) => (wanted.value = false)],
      ['left', () => stop()],
    ])('gives the late lock back: %s', async (_, end) => {
      const answer = deferred<WakeLockSentinel>()
      browser.request.mockReturnValueOnce(answer.promise)
      const { wanted } = await start(true)

      end(wanted)
      await flushPromises()
      answer.resolve(await browser.grant())
      await flushPromises()

      expect(browser.held()).toBe(0)
    })

    it('holds one lock after a short look at another app', async () => {
      const answer = deferred<WakeLockSentinel>()
      browser.request.mockReturnValueOnce(answer.promise)
      const { refused } = await start(true)

      browser.hide()
      browser.show()
      await flushPromises()
      answer.reject(new DOMException('hidden', 'NotAllowedError'))
      await flushPromises()

      expect(refused.value).toBe(false)
      expect(browser.held()).toBe(1)
    })
  })
})
