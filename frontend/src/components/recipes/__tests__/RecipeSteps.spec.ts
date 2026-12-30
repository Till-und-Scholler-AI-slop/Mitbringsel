import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/i18n'
import { SCREEN_ON_STORAGE_KEY } from '@/services/screenOn'
import { stubWakeLock } from '@/test/wakeLock'

import RecipeSteps from '../RecipeSteps.vue'

// The switch "Bildschirm anlassen" at "Zubereitung" (#647). When the lock is
// taken and given back is in useWakeLock.spec.ts.

let browser: ReturnType<typeof stubWakeLock>
let wrapper: VueWrapper

beforeEach(() => {
  localStorage.clear()
  browser = stubWakeLock()
})

afterEach(() => {
  wrapper.unmount()
  browser.restore()
  vi.restoreAllMocks()
})

async function mountSteps(locale: 'de' | 'en' = 'de') {
  wrapper = mount(RecipeSteps, {
    props: { steps: ['Zwiebel schneiden.'], lang: 'de' },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
  await flushPromises()
}

const screenSwitch = () => wrapper.get('[role="switch"]')

describe('RecipeSteps, the switch for the screen', () => {
  it.each([
    ['de', 'Bildschirm anlassen'],
    ['en', 'Keep screen on'],
  ] as const)('is off at first, in %s', async (locale, name) => {
    await mountSteps(locale)

    expect(screenSwitch().attributes('aria-label')).toBe(name)
    expect(screenSwitch().text().replaceAll('\u00ad', '')).toBe(name)
    expect(screenSwitch().attributes('aria-checked')).toBe('false')
    expect(browser.request).not.toHaveBeenCalled()
    // Not part of the heading, which names the section.
    expect(wrapper.get('h2').text()).not.toContain(name)
  })

  it('is missing where the browser cannot do it', async () => {
    browser.restore()
    await mountSteps()

    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
  })

  it('keeps the screen on, and the next recipe starts the same way', async () => {
    await mountSteps()
    await screenSwitch().trigger('click')
    await flushPromises()
    expect(screenSwitch().attributes('aria-checked')).toBe('true')
    expect(browser.held()).toBe(1)

    wrapper.unmount()
    expect(browser.held()).toBe(0)

    await mountSteps()
    expect(screenSwitch().attributes('aria-checked')).toBe('true')
    expect(browser.held()).toBe(1)
  })

  it('stays off for the next recipe once switched off', async () => {
    localStorage.setItem(SCREEN_ON_STORAGE_KEY, 'on')
    await mountSteps()
    await screenSwitch().trigger('click')
    await flushPromises()
    expect(browser.held()).toBe(0)

    wrapper.unmount()
    await mountSteps()
    expect(screenSwitch().attributes('aria-checked')).toBe('false')
  })

  it('says it when the browser refuses, until a tap helps', async () => {
    localStorage.setItem(SCREEN_ON_STORAGE_KEY, 'on')
    browser.refuse()
    await mountSteps()
    expect(wrapper.get('[role="status"]').text()).toContain('Tippe einmal auf die Seite')

    browser.allow()
    await wrapper.get('.steps').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('')
  })

  it('works without storage, only not remembered', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    await mountSteps()

    await screenSwitch().trigger('click')
    await flushPromises()

    expect(browser.held()).toBe(1)
  })
})
