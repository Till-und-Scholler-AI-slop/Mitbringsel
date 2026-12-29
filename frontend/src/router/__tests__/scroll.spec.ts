import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createMemoryHistory, type RouteLocationNormalized } from 'vue-router'

import { createTestRouter } from '@/test/helpers'

import { createAppRouter } from '../index'
import { scrollBehavior } from '../scroll'
import { holdScroll } from '../scrollHold'

const router = createTestRouter()

// The route a path resolves to, as scrollBehavior gets it.
function at(path: string): RouteLocationNormalized {
  return router.resolve(path) as RouteLocationNormalized
}

const scroll = (to: string, from: string, saved: { left: number; top: number } | null = null) =>
  scrollBehavior(at(to), at(from), saved)

describe('scrollBehavior', () => {
  it.each([
    ['back to the recipes area', '/recipes?area=saved', '/recipes/r1'],
    ['back on any other page', '/', '/settings'],
    ['back from a recipe to the list', '/groups/g1/lists/l1', '/recipes/r1'],
  ])('restores where the page was, %s', async (_, to, from) => {
    expect(await scroll(to, from, { left: 0, top: 640 })).toEqual({ left: 0, top: 640 })
  })

  it('waits for a page that still loads its content (#538)', async () => {
    const release = holdScroll()
    const settled = vi.fn()
    void Promise.resolve(scroll('/recipes/r1', '/', { left: 0, top: 640 })).then(settled)
    await flushPromises()
    expect(settled).not.toHaveBeenCalled()

    release()
    await flushPromises()
    expect(settled).toHaveBeenCalledWith({ left: 0, top: 640 })
  })

  it.each([
    ['from a tile to its recipe', '/recipes/r1', '/recipes'],
    ['into the recipes area', '/recipes', '/'],
    ['from an item to its recipe', '/recipes/r1', '/groups/g1/lists/l1'],
    ['to another area', '/recipes?area=households', '/recipes'],
    ['back to "Mine"', '/recipes', '/recipes?area=saved'],
  ])('starts the new content at its top, %s', (_, to, from) => {
    expect(scroll(to, from)).toEqual({ top: 0 })
  })

  it.each([
    ['the query of the same area changes', '/recipes?q=lins', '/recipes'],
    ['an unknown area is still "Mine"', '/recipes?area=nope', '/recipes'],
    ['a page outside the recipes', '/settings', '/'],
    ['a window opens over the recipes area', '/settings', '/recipes?area=saved'],
    ['the manage household window opens over the recipes area', '/groups/g1/settings', '/recipes'],
    ['a window closes onto the recipes area', '/recipes?area=saved', '/settings/general'],
  ])('keeps the position when %s', (_, to, from) => {
    expect(scroll(to, from)).toBe(false)
  })

  it('is the scrollBehavior of the app router', () => {
    const router = createAppRouter(undefined, createMemoryHistory())

    expect(router.options.scrollBehavior).toBe(scrollBehavior)
  })
})
