import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeGroup, makeMember } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { Group } from '@/types/api'

import ListHeader from '../ListHeader.vue'

beforeEach(() => {
  const fake = createFakeStores()
  fake.stores.sync.indicator = 'synced'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function membersOf(count: number) {
  return Array.from({ length: count }, (_, i) =>
    makeMember({ userId: `u${i + 1}`, displayName: `Person ${i + 1}` }),
  )
}

async function mountHeader(desktop: boolean, group: Group | null = makeGroup()) {
  stubMatchMedia(desktop)
  const router = createTestRouter()
  await router.push('/groups/g1/lists/l1')
  return mount(ListHeader, {
    props: group ? { group } : {},
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
}

describe('ListHeader: household menu', () => {
  it('opens the household menu at the name, with no founding or joining', async () => {
    const wrapper = await mountHeader(false)

    await wrapper.get('.household-menu button.toggle').trigger('click')

    const dialogs = wrapper.findAll('dialog')
    expect(dialogs.filter((d) => d.attributes('open') !== undefined)).toHaveLength(1)
    expect(wrapper.get('dialog[open] h2').text()).toBe('WG Kaiserstraße')
    expect(wrapper.text()).not.toContain('Create household')
    expect(wrapper.text()).not.toContain('Paste invite link')
  })

  it('closes the sync pop-up when the menu opens, and the other way round', async () => {
    const wrapper = await mountHeader(true)
    const cloud = () => wrapper.get('button.cloud')
    const name = () => wrapper.get('.household-menu button.toggle')

    await cloud().trigger('click')
    expect(cloud().attributes('aria-expanded')).toBe('true')

    await name().trigger('click')
    await flushPromises()
    expect(name().attributes('aria-expanded')).toBe('true')
    expect(cloud().attributes('aria-expanded')).toBe('false')

    await cloud().trigger('click')
    await flushPromises()
    expect(cloud().attributes('aria-expanded')).toBe('true')
    expect(name().attributes('aria-expanded')).toBe('false')
  })
})

describe('ListHeader', () => {
  describe('on the phone', () => {
    it('holds the way home, the household name and the cloud in one row', async () => {
      const wrapper = await mountHeader(false)

      const head = wrapper.get('.head')
      const back = head.get('a.back')
      expect(back.attributes('aria-label')).toBe('To the start page')
      expect(back.attributes('href')).toBe('/')
      expect(head.text()).toContain('WG Kaiserstraße')
      expect(head.element.lastElementChild?.querySelector('button.cloud')).not.toBeNull()
      expect(wrapper.findAll('button.cloud')).toHaveLength(1)
      expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    })

    it('shows no member avatars', async () => {
      const wrapper = await mountHeader(false, makeGroup({ members: membersOf(3) }))

      expect(wrapper.find('.members').exists()).toBe(false)
    })

    it('keeps the way home and the cloud while the household is still loading', async () => {
      const wrapper = await mountHeader(false, null)

      expect(wrapper.find('a.back').exists()).toBe(true)
      expect(wrapper.find('button.cloud').exists()).toBe(true)
      expect(wrapper.find('.household').exists()).toBe(false)
    })
  })

  describe('on the desktop', () => {
    it('has no way home, as the sidebar holds it, and the cloud at the end of the row', async () => {
      const wrapper = await mountHeader(true)

      expect(wrapper.find('a.back').exists()).toBe(false)
      expect(wrapper.findAll('button.cloud')).toHaveLength(1)
      const head = wrapper.get('.head').element
      expect(head.lastElementChild?.querySelector('button.cloud')).not.toBeNull()
      expect(wrapper.find('.head .spacer').exists()).toBe(true)
    })

    it('shows four avatars and no "+n" for four members', async () => {
      const wrapper = await mountHeader(true, makeGroup({ members: membersOf(4) }))

      expect(wrapper.findAll('.members .member:not(.more)')).toHaveLength(4)
      expect(wrapper.find('.more').exists()).toBe(false)
    })

    it('shows four avatars and "+8" for twelve members, and names all of them', async () => {
      const wrapper = await mountHeader(true, makeGroup({ members: membersOf(12) }))

      expect(wrapper.findAll('.members .member:not(.more)')).toHaveLength(4)
      const more = wrapper.get('.more')
      expect(more.text()).toBe('+8')
      expect(more.attributes('aria-hidden')).toBe('true')
      const label = wrapper.get('.members').attributes('aria-label')
      expect(label).toBe(
        `Members: ${membersOf(12)
          .map((m) => m.displayName)
          .join(', ')}`,
      )
    })

    it('keeps the cloud while the household is still loading', async () => {
      const wrapper = await mountHeader(true, null)

      expect(wrapper.find('button.cloud').exists()).toBe(true)
      expect(wrapper.find('.members').exists()).toBe(false)
    })
  })
})
