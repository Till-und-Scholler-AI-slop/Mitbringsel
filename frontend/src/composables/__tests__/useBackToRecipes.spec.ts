import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, type RouterHistory } from 'vue-router'

import { installOverlayReturn, overlayBackground } from '@/router/overlayReturn'
import { createTestRouter } from '@/test/helpers'

import { provideBackgroundScope } from '../useBackgroundScope'
import { useBackToRecipes } from '../useBackToRecipes'

// The way back to the recipes (#463) where no page of a recipe can show it:
// behind the window of the settings and after the page is gone. The ways one
// can tap are in RecipesWayBack.spec.ts.

const SAVED = '/recipes?area=saved&q=linsen'
let history: RouterHistory

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  history = createWebHistory()
})

afterEach(() => history.destroy())

async function atRecipe() {
  const router = createTestRouter(undefined, history)
  installOverlayReturn(router)
  await router.push(SAVED)
  await router.push('/recipes/r1')
  const behind = ref(false)
  let way!: ReturnType<typeof useBackToRecipes>
  const Page = defineComponent({
    setup() {
      way = useBackToRecipes()
      return () => null
    },
  })
  const wrapper = mount(
    defineComponent({
      components: { Page },
      setup: () => provideBackgroundScope(behind),
      template: '<Page />',
    }),
    { global: { plugins: [router] } },
  )
  return { router, behind, way, wrapper }
}

describe('useBackToRecipes', () => {
  it('moves only the page behind a window, to the area from before', async () => {
    const { router, behind, way } = await atRecipe()
    behind.value = true
    await router.push('/settings/general')
    await flushPromises()

    way.go()
    await flushPromises()

    expect(way.href.value).toBe(SAVED)
    expect(router.currentRoute.value.fullPath).toBe('/settings/general')
    expect(overlayBackground(router).value?.fullPath).toBe(SAVED)
  })

  it('does not move the next page once its own is gone', async () => {
    const { router, way, wrapper } = await atRecipe()
    wrapper.unmount()
    await router.push('/')
    const go = vi.spyOn(history, 'go')

    way.go()
    await flushPromises()

    expect(go).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/')
  })
})
