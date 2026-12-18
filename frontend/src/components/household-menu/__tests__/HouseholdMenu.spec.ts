import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeGroup, makeMember } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { Group } from '@/types/api'

import HouseholdMenu from '../HouseholdMenu.vue'

const GROUP = makeGroup({
  role: 'admin',
  members: [
    makeMember({ userId: 'u1', displayName: 'Lena', role: 'owner' }),
    makeMember({ userId: 'u2', displayName: 'Mehmet', role: 'admin' }),
  ],
})

beforeEach(() => {
  createFakeStores({ userId: 'u2' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

async function mountMenu(desktop: boolean, group: Group = GROUP) {
  const media = stubMatchMedia(desktop)
  const router = createTestRouter()
  await router.push('/groups/g1/lists/l1')
  const wrapper = mount(HouseholdMenu, {
    props: { group, 'onUpdate:open': (value: boolean) => wrapper.setProps({ open: value }) },
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  return { wrapper, media }
}

type Mounted = Awaited<ReturnType<typeof mountMenu>>['wrapper']
const toggle = (w: Mounted) => w.get('button.toggle')
const sheet = (w: Mounted) => w.find('dialog.sheet')
const popover = (w: Mounted) => w.find('.popover')

describe('HouseholdMenu', () => {
  it('shows the name with a chevron that turns up while open', async () => {
    const { wrapper } = await mountMenu(false)

    expect(toggle(wrapper).text()).toBe('WG Kaiserstraße')
    expect(toggle(wrapper).attributes('aria-haspopup')).toBe('dialog')
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false')

    await toggle(wrapper).trigger('click')

    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true')
  })

  describe('on the phone', () => {
    it('opens a sheet with the name, the house and the viewer line', async () => {
      const { wrapper } = await mountMenu(false)

      await toggle(wrapper).trigger('click')

      const dialog = sheet(wrapper)
      expect(dialog.attributes('open')).toBeDefined()
      expect(toggle(wrapper).attributes('aria-controls')).toBe(dialog.attributes('id'))
      expect(dialog.get('h2').text()).toBe('WG Kaiserstraße')
      expect(dialog.find('.house').exists()).toBe(true)
      expect(dialog.get('.viewer').text()).toBe('2 members · you are Admin')
      expect(dialog.find('.grid').exists()).toBe(true)
      expect(popover(wrapper).exists()).toBe(false)
    })

    it('closes with the sheet (Escape, close button, scrim)', async () => {
      const { wrapper } = await mountMenu(false)
      await toggle(wrapper).trigger('click')

      await sheet(wrapper).trigger('close')

      expect(wrapper.props('open')).toBe(false)
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('false')
    })

    it('closes the sheet before it opens the rename dialog', async () => {
      const { wrapper } = await mountMenu(false)
      await toggle(wrapper).trigger('click')

      await sheet(wrapper).get('button.action').trigger('click')
      await flushPromises()

      expect(sheet(wrapper).attributes('open')).toBeUndefined()
      const open = wrapper.findAll('dialog[open]')
      expect(open).toHaveLength(1)
      expect(open[0]!.get('h2').text()).toBe('Rename household')
      expect(document.activeElement).toBe(toggle(wrapper).element)
    })
  })

  describe('on the desktop', () => {
    it('opens a popover below the name and focuses its first control', async () => {
      const { wrapper } = await mountMenu(true)

      await toggle(wrapper).trigger('click')
      await flushPromises()

      const panel = popover(wrapper)
      expect(panel.attributes('role')).toBe('dialog')
      expect(toggle(wrapper).attributes('aria-controls')).toBe(panel.attributes('id'))
      expect(panel.attributes('aria-labelledby')).toBe(panel.get('h2').attributes('id'))
      expect(document.activeElement).toBe(panel.get('button.invite-button').element)
      expect(sheet(wrapper).exists()).toBe(false)
    })

    it('closes on Escape and gives the focus back to the name', async () => {
      const { wrapper } = await mountMenu(true)
      await toggle(wrapper).trigger('click')
      await flushPromises()

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(popover(wrapper).exists()).toBe(false)
      expect(document.activeElement).toBe(toggle(wrapper).element)
    })

    it('closes on a press next to it, but not on a press inside', async () => {
      const { wrapper } = await mountMenu(true)
      await toggle(wrapper).trigger('click')
      await flushPromises()

      popover(wrapper).element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      await flushPromises()
      expect(popover(wrapper).exists()).toBe(true)

      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      await flushPromises()
      expect(popover(wrapper).exists()).toBe(false)
    })

    it('closes the rename dialog when the admin role goes away', async () => {
      const { wrapper } = await mountMenu(true)
      await toggle(wrapper).trigger('click')
      await popover(wrapper).get('button.action').trigger('click')
      await flushPromises()
      expect(wrapper.find('dialog[open]').exists()).toBe(true)

      await wrapper.setProps({ group: { ...GROUP, role: 'member' } })
      await flushPromises()

      expect(wrapper.find('dialog[open]').exists()).toBe(false)
    })

    it('closes when "Manage" is used and gives the focus to the name', async () => {
      const { wrapper } = await mountMenu(true)
      await toggle(wrapper).trigger('click')
      await flushPromises()

      await popover(wrapper).get('a.action').trigger('click')

      expect(popover(wrapper).exists()).toBe(false)
      // The manage window remembers it and gives it back on close.
      expect(document.activeElement).toBe(toggle(wrapper).element)
    })

    it('closes the popover and opens the rename dialog', async () => {
      const { wrapper } = await mountMenu(true)
      await toggle(wrapper).trigger('click')

      await popover(wrapper).get('button.action').trigger('click')
      await flushPromises()

      expect(popover(wrapper).exists()).toBe(false)
      expect(wrapper.get('dialog[open] h2').text()).toBe('Rename household')
    })
  })

  it('closes when the window crosses 48rem', async () => {
    const { wrapper, media } = await mountMenu(true)
    await toggle(wrapper).trigger('click')

    await flushPromises()
    expect(popover(wrapper).element.contains(document.activeElement)).toBe(true)

    media.change(false)
    await flushPromises()

    expect(wrapper.props('open')).toBe(false)
    expect(sheet(wrapper).attributes('open')).toBeUndefined()
    expect(document.activeElement).toBe(toggle(wrapper).element)
  })

  it('closes when it shows another household', async () => {
    const { wrapper } = await mountMenu(true)
    await toggle(wrapper).trigger('click')

    await wrapper.setProps({ group: makeGroup({ id: 'g2', name: 'Familie' }) })
    await flushPromises()

    expect(popover(wrapper).exists()).toBe(false)
    expect(toggle(wrapper).text()).toBe('Familie')
  })
})
