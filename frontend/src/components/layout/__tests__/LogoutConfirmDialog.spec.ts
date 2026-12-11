import { afterEach, describe, expect, it, vi } from 'vitest'

import { mountDialog as mountWithDialog } from '@/test/helpers'

import LogoutConfirmDialog from '../LogoutConfirmDialog.vue'

afterEach(() => {
  vi.restoreAllMocks()
})

function mountDialog(
  props: { pendingCount?: number; loading?: boolean; error?: string | null } = {},
) {
  return mountWithDialog(LogoutConfirmDialog, {
    props: { pendingCount: 2, ...props },
  })
}

describe('LogoutConfirmDialog', () => {
  it('blocks confirming offline with the logout offline hint', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const wrapper = mountDialog()

    expect(wrapper.get('[role="status"]').text()).toBe(
      'Signing out requires an internet connection so your session actually ends.',
    )
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.cancel').attributes('disabled')).toBeUndefined()
  })

  it('shows an inline error alert when passed', () => {
    const wrapper = mountDialog({ error: 'The server cannot be reached.' })

    expect(wrapper.get('[role="alert"]').text()).toContain('The server cannot be reached.')
  })
})
