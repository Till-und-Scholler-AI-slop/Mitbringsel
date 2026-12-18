import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import { ICONS } from '@/components/base/icons'
import { createAppI18n } from '@/i18n'

import BaseSyncButton from '../BaseSyncButton.vue'

type Props = { state: 'synced' | 'offline'; pendingCount: number; heldCount?: number }

function mountButton(props: Props, locale: 'de' | 'en' = 'en') {
  return mount(BaseSyncButton, {
    props,
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
}

type Mounted = ReturnType<typeof mountButton>
const cloud = (w: Mounted) => w.get('button.cloud')
const popup = (w: Mounted) => w.find('[role="dialog"]')
const iconPaths = (w: Mounted) =>
  cloud(w)
    .findAll('svg path')
    .map((p) => p.attributes('d'))

async function openPopup(w: Mounted) {
  await cloud(w).trigger('click')
  return popup(w)
}

describe('BaseSyncButton', () => {
  it.each([
    ['synced', 0, 'sync--online', 'cloudCheck', null],
    ['synced', 2, 'sync--online', 'cloudUpload', '2'],
    ['offline', 0, 'sync--offline', 'cloudOff', null],
    ['offline', 3, 'sync--offline', 'cloudOff', '3'],
  ] as const)(
    '%s with %i pending: %s, icon %s, badge %s',
    (state, pendingCount, colors, icon, badge) => {
      const wrapper = mountButton({ state, pendingCount })

      expect(wrapper.classes()).toContain(colors)
      expect(iconPaths(wrapper)).toEqual([...ICONS[icon]])
      expect(cloud(wrapper).text()).toBe(badge ?? '')
      expect(wrapper.find('.badge').exists()).toBe(badge !== null)
    },
  )

  it('caps the badge at 99+', () => {
    expect(mountButton({ state: 'synced', pendingCount: 99 }).get('.badge').text()).toBe('99')
    expect(mountButton({ state: 'synced', pendingCount: 100 }).get('.badge').text()).toBe('99+')
  })

  it.each([
    ['en', 'synced', 0, 'Sync status: All synced. Tap for an explanation.'],
    ['en', 'synced', 1, 'Sync status: 1 change is being sent. Tap for an explanation.'],
    ['en', 'offline', 0, 'Sync status: You’re offline. Tap for an explanation.'],
    ['en', 'offline', 4, 'Sync status: Offline · 4 changes waiting. Tap for an explanation.'],
    ['de', 'synced', 0, 'Sync-Status: Alles synchron. Antippen für eine Erklärung.'],
    ['de', 'synced', 2, 'Sync-Status: 2 Änderungen werden gesendet. Antippen für eine Erklärung.'],
    ['de', 'offline', 0, 'Sync-Status: Du bist offline. Antippen für eine Erklärung.'],
    ['de', 'offline', 1, 'Sync-Status: Offline · 1 Änderung wartet. Antippen für eine Erklärung.'],
  ] as const)('%s, %s with %i pending: names the state in its label', (locale, state, n, label) => {
    const wrapper = mountButton({ state, pendingCount: n }, locale)

    expect(cloud(wrapper).attributes('aria-label')).toBe(label)
  })

  it('opens the pop-up on a press and closes it on the next', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    expect(cloud(wrapper).attributes('aria-expanded')).toBe('false')
    expect(cloud(wrapper).attributes('aria-controls')).toBeUndefined()
    expect(popup(wrapper).exists()).toBe(false)

    const opened = await openPopup(wrapper)
    expect(cloud(wrapper).attributes('aria-expanded')).toBe('true')
    expect(cloud(wrapper).attributes('aria-controls')).toBe(opened.attributes('id'))
    const titleId = opened.attributes('aria-labelledby')
    expect(opened.get(`#${titleId}`).text()).toBe('All synced')
    expect(opened.attributes('aria-modal')).toBeUndefined()

    await cloud(wrapper).trigger('click')
    expect(popup(wrapper).exists()).toBe(false)
    expect(cloud(wrapper).attributes('aria-expanded')).toBe('false')
    expect(cloud(wrapper).attributes('aria-controls')).toBeUndefined()
  })

  it('closes on Escape and puts focus back on the cloud', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    await openPopup(wrapper)
    ;(document.body as HTMLElement).focus()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()

    expect(popup(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(cloud(wrapper).element)
  })

  it('leaves focus on another element when Escape is pressed there', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    const input = document.body.appendChild(document.createElement('input'))
    // Opened by a press that did not focus the cloud (as in Safari), then
    // focus moved on to an input elsewhere.
    await openPopup(wrapper)
    input.focus()

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(popup(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('ignores an Escape another component already handled', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    await openPopup(wrapper)

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    event.preventDefault()
    document.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(popup(wrapper).exists()).toBe(true)
  })

  it('closes when focus leaves the cloud by Tab, but not when it goes nowhere', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    const input = document.body.appendChild(document.createElement('input'))
    await openPopup(wrapper)
    ;(cloud(wrapper).element as HTMLButtonElement).focus()

    // A press on the pop-up text blurs the cloud without a new target.
    ;(cloud(wrapper).element as HTMLButtonElement).blur()
    await wrapper.vm.$nextTick()
    expect(popup(wrapper).exists()).toBe(true)

    ;(cloud(wrapper).element as HTMLButtonElement).focus()
    input.focus()
    await wrapper.vm.$nextTick()
    expect(popup(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('closes on a press outside, but not on a press inside the pop-up', async () => {
    const wrapper = mountButton({ state: 'offline', pendingCount: 0 })
    const opened = await openPopup(wrapper)

    opened.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(popup(wrapper).exists()).toBe(true)

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(popup(wrapper).exists()).toBe(false)
  })

  it.each([
    [
      'en',
      'synced',
      0,
      'All synced',
      'Everyone in the household sees the same state. Your changes have arrived.',
    ],
    [
      'en',
      'synced',
      1,
      '1 change is being sent',
      'It’ll reach the others in a moment. You can just keep going.',
    ],
    [
      'en',
      'synced',
      5,
      '5 changes are being sent',
      'They’ll reach the others in a moment. You can just keep going.',
    ],
    [
      'en',
      'offline',
      0,
      'You’re offline',
      'You can still tick off and add items. The others will see it as soon as you’re back online.',
    ],
    [
      'en',
      'offline',
      1,
      'Offline · 1 change waiting',
      'It’s saved on this device and goes out by itself as soon as you’re back online.',
    ],
    [
      'en',
      'offline',
      2,
      'Offline · 2 changes waiting',
      'They’re saved on this device and go out by themselves as soon as you’re back online.',
    ],
    [
      'de',
      'synced',
      0,
      'Alles synchron',
      'Alle im Haushalt sehen denselben Stand. Deine Änderungen sind angekommen.',
    ],
    [
      'de',
      'synced',
      1,
      '1 Änderung wird gesendet',
      'Sie ist gleich bei den anderen. Du kannst einfach weitermachen.',
    ],
    [
      'de',
      'synced',
      3,
      '3 Änderungen werden gesendet',
      'Sie sind gleich bei den anderen. Du kannst einfach weitermachen.',
    ],
    [
      'de',
      'offline',
      0,
      'Du bist offline',
      'Du kannst trotzdem abhaken und eintragen. Die anderen sehen es, sobald du wieder online bist.',
    ],
    [
      'de',
      'offline',
      1,
      'Offline · 1 Änderung wartet',
      'Sie ist auf diesem Gerät gespeichert und geht von selbst raus, sobald du wieder online bist.',
    ],
    [
      'de',
      'offline',
      7,
      'Offline · 7 Änderungen warten',
      'Sie sind auf diesem Gerät gespeichert und gehen von selbst raus, sobald du wieder online bist.',
    ],
  ] as const)(
    '%s, %s with %i pending: explains the state',
    async (locale, state, n, title, text) => {
      const wrapper = mountButton({ state, pendingCount: n }, locale)
      const opened = await openPopup(wrapper)

      expect(opened.get('h2').text()).toBe(title)
      expect(opened.get('.text').text()).toBe(text)
    },
  )

  it('updates the open pop-up when the state changes', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })
    await openPopup(wrapper)

    await wrapper.setProps({ state: 'offline', pendingCount: 2 })

    expect(popup(wrapper).get('h2').text()).toBe('Offline · 2 changes waiting')
  })

  it.each([
    ['synced', 0],
    ['offline', 3],
  ] as const)(
    'keeps the status line empty when inserted (%s, %i pending)',
    (state, pendingCount) => {
      const status = mountButton({ state, pendingCount }).get('[role="status"]')

      expect(status.classes()).toContain('sr-only')
      expect(status.text()).toBe('')
    },
  )

  it('does not announce a change of language without a change of state', async () => {
    const i18n = createAppI18n(['en'], null)
    const wrapper = mount(BaseSyncButton, {
      props: { state: 'synced', pendingCount: 0 },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })

    i18n.global.locale.value = 'de'
    await nextTick()

    expect(cloud(wrapper).attributes('aria-label')).toContain('Alles synchron')
    expect(wrapper.get('[role="status"]').text()).toBe('')
  })

  it('can be opened and closed by the parent through v-model:open', async () => {
    const wrapper = mountButton({ state: 'synced', pendingCount: 0 })

    await wrapper.setProps({ open: true } as Partial<Props>)
    expect(popup(wrapper).exists()).toBe(true)

    await cloud(wrapper).trigger('click')
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  describe('status line', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    function mountStatus(props: Props) {
      const wrapper = mountButton(props)
      const status = () => wrapper.get('[role="status"]').text()
      return { wrapper, status }
    }

    it('stays quiet when an online change is sent within 2 s', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })

      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(500)
      await wrapper.setProps({ pendingCount: 0 })
      expect(status()).toBe('')

      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(status()).toBe('')
    })

    it('announces sending that takes 2 s once, then All synced', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })

      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(1999)
      await nextTick()
      expect(status()).toBe('')

      vi.advanceTimersByTime(1)
      await nextTick()
      expect(status()).toBe('1 change is being sent')

      await wrapper.setProps({ pendingCount: 2 })
      expect(status()).toBe('1 change is being sent')

      await wrapper.setProps({ pendingCount: 0 })
      expect(status()).toBe('All synced')
    })

    it('does not restart the 2 s when the count changes meanwhile', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })

      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(1500)
      await wrapper.setProps({ pendingCount: 2 })
      vi.advanceTimersByTime(500)
      await nextTick()

      expect(status()).toBe('2 changes are being sent')
    })

    it.each([
      [0, 'You’re offline'],
      [2, 'Offline · 2 changes waiting'],
    ] as const)(
      'announces going offline with %i pending at once, also while closed',
      async (pendingCount, said) => {
        const { wrapper, status } = mountStatus({ state: 'synced', pendingCount })

        await wrapper.setProps({ state: 'offline' })

        expect(status()).toBe(said)
        expect(popup(wrapper).exists()).toBe(false)
      },
    )

    it('stays quiet when the count changes while offline', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ state: 'offline' })

      await wrapper.setProps({ pendingCount: 1 })
      await wrapper.setProps({ pendingCount: 2 })
      vi.advanceTimersByTime(5000)
      await nextTick()

      expect(status()).toBe('You’re offline')
    })

    it('says only All synced when back online and sending is quick', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ state: 'offline' })
      await wrapper.setProps({ pendingCount: 2 })

      await wrapper.setProps({ state: 'synced' })
      vi.advanceTimersByTime(500)
      await wrapper.setProps({ pendingCount: 1 })
      expect(status()).toBe('You’re offline')

      await wrapper.setProps({ pendingCount: 0 })
      expect(status()).toBe('All synced')
    })

    it('announces slow sending after coming back online, then All synced', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ state: 'offline' })
      await wrapper.setProps({ pendingCount: 2 })

      await wrapper.setProps({ state: 'synced' })
      vi.advanceTimersByTime(2000)
      await nextTick()
      expect(status()).toBe('2 changes are being sent')

      await wrapper.setProps({ pendingCount: 0 })
      expect(status()).toBe('All synced')
    })

    it('says All synced when back online after being inserted offline', async () => {
      const { wrapper, status } = mountStatus({ state: 'offline', pendingCount: 0 })

      await wrapper.setProps({ state: 'synced' })

      expect(status()).toBe('All synced')
    })

    it('stays quiet while a removal waits for undo, also after 5 s', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })

      await wrapper.setProps({ pendingCount: 1, heldCount: 1 })
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(status()).toBe('')

      // Undo: the entry is gone without being sent.
      await wrapper.setProps({ pendingCount: 0, heldCount: 0 })
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(status()).toBe('')
    })

    it('starts the 2 s when a waiting removal is committed', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ pendingCount: 1, heldCount: 1 })
      vi.advanceTimersByTime(5000)

      await wrapper.setProps({ heldCount: 0 })
      vi.advanceTimersByTime(1999)
      await nextTick()
      expect(status()).toBe('')

      vi.advanceTimersByTime(1)
      await nextTick()
      expect(status()).toBe('1 change is being sent')
    })

    // While only a removal waiting for undo is left, the title still says
    // "being sent", so "All synced" waits until the undo toast ends (#363).
    it('waits for the end of a held removal before All synced after slow sending', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(2000)
      await nextTick()
      expect(status()).toBe('1 change is being sent')

      await wrapper.setProps({ pendingCount: 2, heldCount: 1 })
      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(10_000)
      await nextTick()
      expect(status()).toBe('1 change is being sent')

      // Commit, then the removal is sent quickly.
      await wrapper.setProps({ heldCount: 0 })
      vi.advanceTimersByTime(500)
      await wrapper.setProps({ pendingCount: 0 })
      expect(status()).toBe('All synced')
    })

    it('waits for the end of a held removal before All synced when back online', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ state: 'offline' })
      await wrapper.setProps({ pendingCount: 1, heldCount: 1 })

      await wrapper.setProps({ state: 'synced' })
      vi.advanceTimersByTime(10_000)
      await nextTick()
      expect(status()).toBe('You’re offline')

      // Undo: nothing is sent.
      await wrapper.setProps({ pendingCount: 0, heldCount: 0 })
      expect(status()).toBe('All synced')
    })

    it('going offline cancels the 2 s and is announced at once', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ pendingCount: 1 })
      vi.advanceTimersByTime(1000)

      await wrapper.setProps({ state: 'offline' })
      expect(status()).toBe('Offline · 1 change waiting')

      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(status()).toBe('Offline · 1 change waiting')
    })

    it('stays quiet when inserted with a full outbox that is then sent', async () => {
      const { wrapper, status } = mountStatus({ state: 'synced', pendingCount: 3 })

      vi.advanceTimersByTime(5000)
      await wrapper.setProps({ pendingCount: 0 })

      expect(status()).toBe('')
    })

    it('leaves no timer behind when removed', async () => {
      const { wrapper } = mountStatus({ state: 'synced', pendingCount: 0 })
      await wrapper.setProps({ pendingCount: 1 })
      expect(vi.getTimerCount()).toBe(1)

      wrapper.unmount()

      expect(vi.getTimerCount()).toBe(0)
    })
  })
})
