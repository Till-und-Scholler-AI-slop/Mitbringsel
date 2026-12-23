import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref, shallowRef } from 'vue'

import { createAppI18n } from '@/i18n'
import type { ImageResult, ImageStatus } from '@/stores/recipeImages'
import { useRecipeImageNewsStore } from '@/stores/recipeImageNews'
import { useToastsStore } from '@/stores/toasts'
import { makeRecipe } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { RecipeDraft } from '@/stores/recipes'

import { useRecipeImageResults } from '../useRecipeImageResults'

// Where the outcome of sending an image is told: on the page of the recipe
// (as news) or anywhere else (as a toast).

const NEW: ImageStatus = {
  key: 'k',
  kind: 'new',
  mark: 'imageWaits',
  onlyInThisTab: false,
  progress: null,
  code: null,
  conflict: null,
}

let fake: FakeStoresContext
let wrapper: VueWrapper
let router: ReturnType<typeof createTestRouter>
let end: (id: string, result: ImageResult) => void
let stopped: boolean
// What waits; null: nothing any more.
const status = shallowRef<ImageStatus | null>(NEW)
const draft = ref<RecipeDraft | null>(null)

beforeEach(async () => {
  status.value = NEW
  draft.value = null
  stopped = false
  fake = createFakeStores({
    overrides: {
      recipes: {
        get: (id) => makeRecipe({ id, title: 'Linsencurry' }),
        draft: () => draft.value,
        imageStatus: () => status.value,
        onImageResult: (listener) => {
          end = listener
          return () => (stopped = true)
        },
      },
    },
  })
  router = createTestRouter()
  await router.push('/recipes')
  const App = defineComponent({
    setup() {
      useRecipeImageResults()
      return () => null
    },
  })
  wrapper = mount(App, {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
  })
})

afterEach(() => wrapper.unmount())

const toasts = () => useToastsStore(fake.pinia)
const news = () => useRecipeImageNewsStore(fake.pinia).news
const WAITING: ImageResult = { kind: 'waiting', code: 'NETWORK' }

describe('useRecipeImageResults', () => {
  it.each<[string, ImageResult, string]>([
    ['no network', WAITING, 'Der Server ist nicht erreichbar.'],
    [
      'no space on the server',
      { kind: 'waiting', code: 'RECIPE_IMAGE_NO_SPACE' },
      'Der Server hat gerade keinen Platz für neue Bilder. Versuche es später noch einmal.',
    ],
    // What an app says that is older than a code of the server.
    ['unknown code', { kind: 'waiting', code: 'BRAND_NEW' }, 'Etwas ist schiefgelaufen.'],
    ['refused', { kind: 'refused', code: 'RECIPE_IMAGE_INVALID' }, 'Der Server nimmt es nicht an.'],
    [
      'changed on another device',
      { kind: 'conflict', conflict: {} as never },
      'Du hast das Bild auch auf einem anderen Gerät geändert. Wähle, was bleibt.',
    ],
  ])('elsewhere it says that the image is missing: %s', async (_, result, detail) => {
    end('r1', result)

    expect(toasts().toasts).toMatchObject([
      {
        kind: 'error',
        text: 'Das Bild zu „Linsencurry“ fehlt noch',
        detail,
        actionLabel: 'Zum Rezept',
      },
    ])
    expect(news()).toBeNull()

    toasts().runAction(toasts().toasts[0]!.id)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/recipes/r1')
  })

  it.each(['crop', 'removed'] as const)('names it a change: %s', (kind) => {
    status.value = { ...NEW, kind }
    end('r1', WAITING)

    expect(toasts().toasts[0]!.text).toBe('Die Änderung am Bild von „Linsencurry“ fehlt noch')
  })

  it.each<ImageResult>([{ kind: 'sent' }, { kind: 'nothing' }, { kind: 'canceled' }])(
    'elsewhere it says nothing about $kind',
    (result) => {
      end('r1', result)

      expect(toasts().toasts).toEqual([])
    },
  )

  it('on the page of the recipe it leaves it to the page', async () => {
    await router.push('/recipes/r1')
    end('r1', WAITING)

    expect(news()).toEqual({ id: 'r1', result: WAITING })
    expect(toasts().toasts).toEqual([])
  })

  it('on the page of another recipe it is a toast', async () => {
    await router.push('/recipes/r2')
    end('r1', WAITING)

    expect(news()).toBeNull()
    expect(toasts().toasts).toHaveLength(1)
  })

  // The outcome can be there before the editor has made way.
  it('in the editor that has just saved it leaves it to the page that comes', async () => {
    await router.push('/recipes/r1/edit')
    end('r1', WAITING)

    expect(news()).toEqual({ id: 'r1', result: WAITING })
  })

  it('in an editor that writes on it is a toast', async () => {
    draft.value = { id: 'r1' } as RecipeDraft
    await router.push('/recipes/r1/edit')
    end('r1', WAITING)

    expect(news()).toBeNull()
    expect(toasts().toasts).toHaveLength(1)
  })

  it('takes the message away on the page of the recipe and after another try', async () => {
    end('r1', WAITING)
    end('r1', WAITING)
    end('r2', WAITING)
    expect(toasts().toasts).toHaveLength(2)

    await router.push('/recipes/r2')
    expect(toasts().toasts).toHaveLength(1)

    end('r1', { kind: 'sent' })
    expect(toasts().toasts).toEqual([])
  })

  // Settled in another tab, or signed out (the store is empty then).
  it('takes the message away once nothing waits any more', async () => {
    end('r1', WAITING)
    status.value = { ...NEW, mark: 'sending' }
    await flushPromises()
    expect(toasts().toasts).toHaveLength(1)

    status.value = null
    await flushPromises()
    expect(toasts().toasts).toEqual([])
  })

  it.each(['/recipes', '/recipes/r1'])('says on %s that a crop has lost its image', async (at) => {
    await router.push(at)
    end('r1', { kind: 'pointless', image: 'new' })
    end('r1', { kind: 'pointless', image: 'removed' })

    expect(toasts().toasts).toMatchObject([
      { kind: 'info', text: '„Linsencurry“ hat schon ein neues Bild', actionLabel: 'Anpassen' },
      { kind: 'info', text: '„Linsencurry“ hat kein Bild mehr', actionLabel: null },
    ])

    toasts().runAction(toasts().toasts[0]!.id)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/recipes/r1/edit')
  })

  it('says that the recipe is gone', () => {
    end('r1', { kind: 'gone' })

    expect(toasts().toasts).toMatchObject([{ kind: 'error', actionLabel: null }])
  })

  it('stops with the app', () => {
    wrapper.unmount()

    expect(stopped).toBe(true)
  })
})
