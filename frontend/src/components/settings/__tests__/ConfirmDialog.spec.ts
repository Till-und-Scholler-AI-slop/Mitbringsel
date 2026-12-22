import { afterEach, describe, expect, it, vi } from 'vitest'

import { mountDialog as mountWithDialog } from '@/test/helpers'

import ConfirmDialog from '../ConfirmDialog.vue'

function mountDialog(
  props: {
    message?: string | string[]
    loading?: boolean
    error?: string | null
    requireOnline?: boolean
    offlineHint?: string
  } = {},
) {
  return mountWithDialog(ConfirmDialog, {
    props: {
      title: 'Delete household?',
      message: 'It cannot be undone.',
      confirmLabel: 'Delete for good',
      cancelLabel: 'Cancel',
      ...props,
    },
  })
}

describe('ConfirmDialog', () => {
  it('shows the question and asks for confirmation', async () => {
    const wrapper = mountDialog()

    expect(wrapper.get('h2').text()).toBe('Delete household?')
    expect(wrapper.get('.message').text()).toBe('It cannot be undone.')
    expect(wrapper.get('.message-icon').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.confirm').classes()).toContain('base-button--danger-solid')

    await wrapper.get('.confirm').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })

  it('shows a list of messages as one paragraph each', () => {
    const wrapper = mountDialog({ message: ['Two changes are lost.', 'One draft is lost.'] })

    expect(wrapper.findAll('.message p').map((text) => text.text())).toEqual([
      'Two changes are lost.',
      'One draft is lost.',
    ])
  })

  it('closes on cancel without confirming', async () => {
    const wrapper = mountDialog()

    await wrapper.get('.cancel').trigger('click')

    expect(wrapper.props('open')).toBe(false)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('shows an error and blocks the buttons while it is working', () => {
    const wrapper = mountDialog({ loading: true, error: 'Something went wrong.' })

    expect(wrapper.get('[role="alert"]').text()).toContain('Something went wrong.')
    expect(wrapper.get('.confirm').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.cancel').attributes('disabled')).toBeDefined()
  })

  it('disables confirm with an offline hint only when requireOnline is enabled', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    const defaultDialog = mountDialog()
    expect(defaultDialog.find('[role="status"]').exists()).toBe(false)
    expect(defaultDialog.get('.confirm').attributes('disabled')).toBeUndefined()
    defaultDialog.unmount()

    const onlineOnly = mountDialog({ requireOnline: true })
    expect(onlineOnly.get('[role="status"]').text()).toBe('Requires an internet connection.')
    expect(onlineOnly.get('.confirm').attributes('disabled')).toBeDefined()
    expect(onlineOnly.get('.cancel').attributes('disabled')).toBeUndefined()
    onlineOnly.unmount()

    const customHint = mountDialog({
      requireOnline: true,
      offlineHint: 'Custom offline explanation.',
    })
    expect(customHint.get('[role="status"]').text()).toBe('Custom offline explanation.')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
