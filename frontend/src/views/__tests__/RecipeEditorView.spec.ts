import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import RecipeEditorView from '../RecipeEditorView.vue'

const ME = 'u1'

let fake: FakeStoresContext

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function mountView(id: string) {
  const router = createTestRouter()
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id } })
  const wrapper = mount(RecipeEditorView, {
    props: { id },
    global: { plugins: [createAppI18n(['de'], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

describe('RecipeEditorView', () => {
  it('opens the draft of a new recipe', async () => {
    const draft = fake.stores.recipes.startNew()

    const { wrapper, router } = await mountView(draft.id)

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(wrapper.get('h1').text()).toBe('Neues Rezept')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
  })

  it('opens a draft stored on this device, e.g. after a reload', async () => {
    const stored: RecipeDraft = {
      id: 'd1',
      baseSeq: null,
      content: { ...emptyRecipeContent(), title: 'Linsencurry', steps: ['A'] },
      editor: null,
      createdAt: '2026-01-02T10:00:00Z',
      updatedAt: '2026-01-02T10:05:00Z',
    }
    fake.storage.readRecipeDrafts.mockResolvedValue([stored])

    const { wrapper } = await mountView('d1')

    expect(wrapper.get<HTMLInputElement>('input.title').element.value).toBe('Linsencurry')
  })

  it('leads to the list for a draft that is not here', async () => {
    const { wrapper, router } = await mountView('gone')

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(wrapper.find('.editor').exists()).toBe(false)
  })

  it('leads to the list for a saved recipe, without starting a draft of it', async () => {
    const recipe = makeRecipe({
      id: 'r1',
      author: { id: ME, displayName: 'Lena', avatarUrl: null },
    })
    fake.storage.readRecipes.mockResolvedValue([recipe])

    const { router } = await mountView('r1')

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft('r1')).toBeNull()
  })

  it('opens the draft of a saved recipe that is here, e.g. reloaded after a conflict', async () => {
    const recipe = makeRecipe({
      id: 'r1',
      title: 'Linsencurry',
      author: { id: ME, displayName: 'Lena', avatarUrl: null },
    })
    fake.storage.readRecipes.mockResolvedValue([recipe])
    fake.storage.readRecipeDrafts.mockResolvedValue([
      {
        id: 'r1',
        baseSeq: recipe.serverSeq,
        content: { ...emptyRecipeContent(), title: 'Linsencurry', steps: ['A'] },
        editor: null,
        createdAt: '2026-01-02T10:00:00Z',
        updatedAt: '2026-01-02T10:05:00Z',
      },
    ])

    const { wrapper, router } = await mountView('r1')

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(wrapper.get('h1').text()).toBe('Rezept bearbeiten')
    expect(wrapper.get<HTMLInputElement>('input.title').element.value).toBe('Linsencurry')
  })
})
