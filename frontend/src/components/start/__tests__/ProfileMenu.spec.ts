import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { createTestRouter } from '@/test/helpers'

import ProfileMenu from '../ProfileMenu.vue'

afterEach(() => {
  vi.restoreAllMocks()
})

async function mountMenu(row = false) {
  const router = createTestRouter()
  await router.push('/')
  const wrapper = mount(ProfileMenu, {
    props: {
      name: 'Lena Müller',
      email: 'lena.mueller@example.com',
      avatarUrl: null,
      row,
    },
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  return { wrapper, router }
}

describe('ProfileMenu', () => {
  it('shows the name in the row variant and is named by it', async () => {
    const { wrapper } = await mountMenu(true)

    const toggle = wrapper.get('.toggle')
    expect(toggle.get('.row-name').text()).toBe('Lena Müller')
    expect(toggle.get('.row-you').text()).toBe("That's you")
    expect(toggle.attributes('aria-label')).toBeUndefined()
    wrapper.unmount()
  })

  it('is closed at first and named after the user', async () => {
    const { wrapper } = await mountMenu()

    const toggle = wrapper.get('.toggle')
    expect(toggle.attributes('aria-label')).toBe('Profile of Lena Müller')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('opens and shows avatar, name, email, and closes with the toggle', async () => {
    const { wrapper } = await mountMenu()

    await wrapper.get('.toggle').trigger('click')
    expect(wrapper.get('.toggle').attributes('aria-expanded')).toBe('true')
    const panel = wrapper.get('.panel')
    expect(panel.get('.head .avatar--initial').text()).toBe('L')
    expect(panel.get('.name').text()).toBe('Lena Müller')
    expect(panel.get('.email').text()).toBe('lena.mueller@example.com')

    await wrapper.get('.toggle').trigger('click')
    expect(wrapper.find('.panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('links to /settings, closes the pop-up, focuses the toggle, and navigates on click', async () => {
    const { wrapper, router } = await mountMenu()
    await wrapper.get('.toggle').trigger('click')

    const settingsLink = wrapper.get('.panel a')
    expect(settingsLink.text()).toBe('Settings')
    expect(settingsLink.attributes('href')).toBe('/settings')

    await settingsLink.trigger('click')
    await flushPromises()

    expect(wrapper.find('.panel').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
    expect(router.currentRoute.value.name).toBe('settings')
    wrapper.unmount()
  })

  it('closes on Escape and gives the focus back to the button', async () => {
    const { wrapper } = await mountMenu()
    await wrapper.get('.toggle').trigger('click')

    await wrapper.get('.panel button').trigger('keydown.esc')

    expect(wrapper.find('.panel').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
    wrapper.unmount()
  })

  it('closes on a press outside but not inside', async () => {
    const { wrapper } = await mountMenu()
    await wrapper.get('.toggle').trigger('click')

    await wrapper.get('.panel').trigger('pointerdown')
    expect(wrapper.find('.panel').exists()).toBe(true)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('reports the logout and closes', async () => {
    const { wrapper } = await mountMenu()
    await wrapper.get('.toggle').trigger('click')

    await wrapper.get('.panel button').trigger('click')

    expect(wrapper.emitted('logout')).toHaveLength(1)
    expect(wrapper.find('.panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    { name: 'header variant', row: false },
    { name: 'sidebar row variant', row: true },
  ])('disables logout with an offline hint in the $name and re-enables online', async ({ row }) => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountMenu(row)
    await wrapper.get('.toggle').trigger('click')

    const button = wrapper.get('.panel button')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.get('.panel [role="status"]').text()).toBe(
      'Signing out requires an internet connection so your session actually ends.',
    )

    await button.trigger('click')
    expect(wrapper.emitted('logout')).toBeUndefined()
    expect(wrapper.find('.panel').exists()).toBe(true)

    spy.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.panel button').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.panel [role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
