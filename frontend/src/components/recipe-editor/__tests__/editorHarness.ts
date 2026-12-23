import { vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideModalStack } from '@/composables/useModalStack'
import { createAppI18n } from '@/i18n'
import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import type { FakeStoresContext } from '@/test/stores'
import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import RecipeEditor from '../RecipeEditor.vue'

// Mounting the recipe editor at its route, for the specs of its later
// parts: through a RouterView, so the leave guard and the way to the list
// work as in the app.

const STUB = { template: '<p />' }

/** An ingredient of the step `step` (1-based), the rest empty. */
export function ing(name: string, step: number, more: Partial<RecipeIngredientInput> = {}) {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step,
    ...more,
  }
}

/**
 * A draft in the store, as if written a minute ago and stored on this device.
 * A clock the spec pinned stays pinned where it was.
 */
export function storedDraft(
  fake: FakeStoresContext,
  content: Partial<RecipeContent>,
  editor: unknown = null,
): RecipeDraft {
  const pinned = vi.isFakeTimers()
  const now = Date.now()
  if (!pinned) vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now - 60 * 1000)
  const started = fake.stores.recipes.startNew()
  if (pinned) vi.setSystemTime(now)
  else vi.useRealTimers()
  fake.stores.recipes.updateDraft(started.id, { ...emptyRecipeContent(), ...content }, editor)
  return fake.stores.recipes.draft(started.id)!
}

/**
 * The editor at /recipes/:id/edit, opened from the list. `withToasts`: next to
 * the toasts, which know the open dialogs, as in App.vue.
 */
export async function mountEditor(
  fake: FakeStoresContext,
  start: RecipeDraft,
  locale: 'de' | 'en' = 'de',
  { withToasts = false } = {},
): Promise<{ wrapper: ReturnType<typeof mount>; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: STUB },
      {
        path: '/recipes/:id/edit',
        name: 'recipe-edit',
        component: defineComponent({ setup: () => () => h(RecipeEditor, { draft: start }) }),
      },
    ],
  })
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: start.id } })
  const app = defineComponent({
    setup() {
      if (!withToasts) return () => h(RouterView)
      const { topDialog } = provideModalStack()
      return () => h('div', [h(RouterView), h(AppToasts, { teleportTo: topDialog.value })])
    },
  })
  const wrapper = mount(app, {
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}
