import { describe, expect, it } from 'vitest'

import { createTestRouter } from '@/test/helpers'

import { closeSettings, installSettingsReturn, isSettingsPath } from '../settingsReturn'

describe('isSettingsPath', () => {
  it.each([
    { path: '/settings', want: true },
    { path: '/settings/general', want: true },
    { path: '/settings/account', want: true },
    { path: '/settings-other', want: false },
    { path: '/groups/g1/settings', want: false },
    { path: '/', want: false },
  ])('returns $want for $path', ({ path, want }) => {
    expect(isSettingsPath(path)).toBe(want)
  })
})

describe('settings return navigation', () => {
  it('returns to the prior in-app route even after switching settings sections', async () => {
    const router = createTestRouter()
    installSettingsReturn(router)

    await router.push('/groups/g1/lists/l2')
    await router.push('/settings/general')
    await router.push('/settings/account')
    await router.push('/settings/general')

    await closeSettings(router)

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
  })

  it('goes home when /settings was opened directly', async () => {
    const router = createTestRouter()
    installSettingsReturn(router)

    await router.push('/settings/account')

    await closeSettings(router)

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('goes home instead of returning to /login', async () => {
    const router = createTestRouter()
    installSettingsReturn(router)

    await router.push('/login?next=/settings/account')
    await router.push('/settings/account')

    await closeSettings(router)

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('replaces the saved path after leaving settings and entering again from elsewhere', async () => {
    const router = createTestRouter()
    installSettingsReturn(router)

    await router.push('/groups/g1/lists/l2')
    await router.push('/settings/general')
    await router.push('/')
    await router.push('/settings/account')

    await closeSettings(router)

    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('keeps state isolated between router instances', async () => {
    const first = createTestRouter()
    const second = createTestRouter()
    installSettingsReturn(first)
    installSettingsReturn(second)

    await first.push('/groups/g1/lists/l2')
    await first.push('/settings/general')
    await second.push('/settings/account')

    await closeSettings(second)
    await closeSettings(first)

    expect(second.currentRoute.value.name).toBe('home')
    expect(first.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
  })
})
