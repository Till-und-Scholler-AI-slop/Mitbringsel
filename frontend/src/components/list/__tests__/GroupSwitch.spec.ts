import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { createAppI18n } from '@/i18n'
import { GROUP_SWITCH_NEW_MS } from '@/services/groupedLists'

import GroupSwitch from '../GroupSwitch.vue'

const HINT =
  'Nur für dich, auf diesem Gerät. Eure Reihenfolge bleibt und gilt jetzt in jeder Gruppe.'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

function setup({ on = false, locale = 'de' as 'de' | 'en' } = {}) {
  const wrapper = mount(GroupSwitch, {
    props: {
      modelValue: on,
      'onUpdate:modelValue': (value: boolean) => wrapper.setProps({ modelValue: value }),
    },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
  onTestFinished(() => wrapper.unmount())
  const button = () => wrapper.get('[role="switch"]')
  return {
    wrapper,
    button,
    flip: () => button().trigger('click'),
    isNew: () => wrapper.find('.new').exists(),
    hint: () => wrapper.find('.hint'),
  }
}

describe('GroupSwitch', () => {
  it.each([
    ['de', 'Nach Kategorien', 'Neu'],
    ['en', 'By category', 'New'],
  ] as const)('%s: "new" describes the switch, its name stays the same', (locale, name, mark) => {
    const { button } = setup({ locale })

    expect(button().attributes('aria-label')).toBe(name)
    // As shown, with a place to break the long word.
    expect(button().text().replace('\u00ad', '')).toBe(name)
    const description = document.getElementById(button().attributes('aria-describedby')!)
    expect(description?.textContent).toBe(mark)
  })

  it('explains itself the first time, and only then', async () => {
    const { button, flip, isNew, hint } = setup()

    await flip()
    expect(button().attributes('aria-checked')).toBe('true')
    expect(hint().get('p').text()).toBe(HINT)
    expect(isNew()).toBe(false)
    expect(button().attributes('aria-describedby')).toBeUndefined()

    await flip()
    expect(hint().exists()).toBe(false)
    await flip()
    expect(hint().exists()).toBe(false)

    // Another list, or after a reload.
    const next = setup()
    expect(next.isNew()).toBe(false)
    await next.flip()
    expect(next.hint().exists()).toBe(false)
  })

  it('puts the hint into a status region that was there before', async () => {
    const { wrapper, flip, hint } = setup()
    const region = wrapper.get('[role="status"]').element

    await flip()

    expect(region.contains(hint().element)).toBe(true)
  })

  it('closes the hint and gives the focus to the switch', async () => {
    const { button, flip, hint } = setup()
    await flip()

    const close = hint().get('button')
    expect(close.attributes('aria-label')).toBe('Hinweis schließen')
    ;(close.element as HTMLElement).focus()
    await close.trigger('click')

    expect(hint().exists()).toBe(false)
    expect(document.activeElement).toBe(button().element)
    expect(button().attributes('aria-checked')).toBe('true')
  })

  it('is not new any more 14 days after it was first shown', () => {
    setup()
    vi.advanceTimersByTime(GROUP_SWITCH_NEW_MS - 1)
    expect(setup().isNew()).toBe(true)

    vi.advanceTimersByTime(1)
    expect(setup().isNew()).toBe(false)
  })

  it('still explains itself if it is used for the first time after that', async () => {
    setup()
    vi.advanceTimersByTime(GROUP_SWITCH_NEW_MS)
    const { flip, hint } = setup()

    await flip()

    expect(hint().exists()).toBe(true)
  })

  it('explains nothing when the first use switches the groups off', async () => {
    const { button, flip, hint } = setup({ on: true })

    await flip()

    expect(button().attributes('aria-checked')).toBe('false')
    expect(hint().exists()).toBe(false)
  })

  it('does not explain again what another tab has explained meanwhile', async () => {
    const here = setup()
    await setup().flip()

    await here.flip()

    expect(here.hint().exists()).toBe(false)
    expect(here.isNew()).toBe(false)
  })

  it('switches without storage, but neither marks nor explains', async () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    const { button, flip, isNew, hint } = setup()

    expect(isNew()).toBe(false)
    await flip()

    expect(button().attributes('aria-checked')).toBe('true')
    expect(hint().exists()).toBe(false)
  })
})
