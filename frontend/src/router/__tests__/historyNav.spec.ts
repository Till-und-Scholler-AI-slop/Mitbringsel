import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWebHistory, type RouterHistory } from 'vue-router'

import { createTestRouter } from '@/test/helpers'

import { backOrReplace, entryBefore } from '../historyNav'

// Use createWebHistory() under jsdom because createMemoryHistory() keeps
// state as `{}` without populating `state.back`.
const histories: RouterHistory[] = []

function createWebTestRouter() {
  const history = createWebHistory()
  histories.push(history)
  return { router: createTestRouter(undefined, history), history }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.restoreAllMocks()
})

describe('backOrReplace', () => {
  it('goes back when the previous history entry matches the target', async () => {
    const { router, history } = createWebTestRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const backSpy = vi.spyOn(router, 'back')
    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length

    await backOrReplace(router, '/groups/g1/lists/l1')

    expect(backSpy).toHaveBeenCalledTimes(1)
    expect(replaceSpy).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })
    expect(window.history.length).toBe(lengthBefore)
    expect(history.state.current).toBe('/groups/g1/lists/l1')
  })

  it('replaces the current entry on direct entry with no previous history entry', async () => {
    window.history.replaceState(null, '', '/settings/account')
    const { router } = createWebTestRouter()
    await router.push('/settings/account')

    const backSpy = vi.spyOn(router, 'back')
    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length

    await backOrReplace(router, { name: 'home' })

    expect(backSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalledWith({ name: 'home' })
    expect(router.currentRoute.value.name).toBe('home')
    expect(window.history.length).toBe(lengthBefore)
  })

  it('replaces the current entry when the previous history entry is a different route', async () => {
    const { router } = createWebTestRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')
    await router.push('/settings/account')

    const backSpy = vi.spyOn(router, 'back')
    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length

    await backOrReplace(router, '/groups/g1/lists/l1')

    expect(backSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalledWith('/groups/g1/lists/l1')
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(window.history.length).toBe(lengthBefore)
  })

  it('settles right after back() even if no navigation follows', async () => {
    const { router } = createWebTestRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')
    const afterEach = vi.fn()
    router.afterEach(afterEach)
    // A back() that never reaches the router (or fails in a guard) must not hang.
    vi.spyOn(router, 'back').mockImplementation(() => undefined)

    await expect(backOrReplace(router, '/groups/g1/lists/l1')).resolves.toBeUndefined()
    expect(afterEach).not.toHaveBeenCalled()
  })
})

describe('entryBefore', () => {
  it('is the entry before with its query, if it shows that route', async () => {
    const { router } = createWebTestRouter()
    await router.push('/recipes?area=saved&q=linsen')
    expect(entryBefore(router, 'recipes')).toBeNull()

    await router.push('/recipes/r1')

    expect(entryBefore(router, 'recipes')).toBe('/recipes?area=saved&q=linsen')
    expect(entryBefore(router, 'recipe')).toBeNull()
    expect(entryBefore(router, 'home')).toBeNull()
  })

  it('is an entry backOrReplace goes back to, whatever was searched', async () => {
    const { router } = createWebTestRouter()
    await router.push({
      path: '/recipes',
      query: { q: 'Crème & 50 % + "Öl", süß?', area: 'saved' },
    })
    const { fullPath } = router.currentRoute.value
    await router.push('/recipes/r1')
    const replaceSpy = vi.spyOn(router, 'replace')

    await backOrReplace(router, entryBefore(router, 'recipes')!)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(fullPath))
    expect(replaceSpy).not.toHaveBeenCalled()
  })
})
