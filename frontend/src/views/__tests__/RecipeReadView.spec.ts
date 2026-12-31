import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeIngredient } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// The recipe view /recipes/:id (#285, A7). What the slip, the menu and the
// other parts do by themselves is in the specs of components/recipes/.

const ME = 'u1'

function ing(name: string, step: number | null, more: Partial<RecipeIngredient> = {}) {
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

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    servings: 4,
    durationMinutes: 35,
    visibility: 'households',
    diets: ['vegetarian', 'vegan'],
    course: 'main',
    steps: ['Zwiebel schneiden.', 'Köcheln lassen.'],
    ingredients: [
      ing('Salz', null),
      ing('Zwiebel', 1, { quantity: 1 }),
      ing('Rote Linsen', 2, { quantity: 250, unit: 'g', note: 'gewaschen', optional: true }),
    ],
    ...overrides,
  })
}

function draftOf(id: string, baseSeq: number | null): RecipeDraft {
  return {
    id,
    baseSeq,
    content: { ...emptyRecipeContent(), title: 'Linsencurry neu' },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:05:00Z',
  }
}

let fake: FakeStoresContext

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([
    makeGroup({ id: 'g1', name: 'WG Kaiserstraße' }),
    makeGroup({ id: 'g2', name: 'Familie' }),
  ])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  // Remove the stubbed Popover API again.
  delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
  delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
  document.body.innerHTML = ''
})

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const toasts = () => useToastsStore(fake.pinia).toasts

async function mountView(id = 'r1') {
  const router = createTestRouter()
  await router.push('/recipes')
  await router.push({ name: 'recipe', params: { id } })
  const wrapper = mount(RecipeReadView, {
    props: { id },
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

// "Rezept löschen" in the menu "⋯".
async function askDelete(wrapper: VueWrapper) {
  await wrapper.get('[aria-haspopup="menu"]').trigger('click')
  await flushPromises()
  await wrapper.get('[role="menuitem"]').trigger('click')
  await flushPromises()
}

async function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await flushPromises()
}

describe('RecipeReadView', () => {
  it('loads the recipe fresh and shows what it says', async () => {
    fake.services.recipes.get.mockResolvedValue(curry())

    const { wrapper } = await mountView()

    expect(fake.services.recipes.get).toHaveBeenCalledWith('r1')
    expect(wrapper.get('h1').text()).toBe('Linsencurry')
    expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')
    expect(textOf(wrapper.get('.duration').element)).toBe('Dauer: 35 Min.')
    expect(wrapper.get('.visibility').text()).toBe('Meine Haushalte')
    expect(wrapper.findAll('.tags li').map((li) => li.text())).toEqual(['Vegan', 'Hauptgericht'])
    // Ingredients by step, those of no step first; steps numbered.
    expect(wrapper.findAll('.slip h3').map((h) => h.text())).toEqual(['Schritt 1', 'Schritt 2'])
    expect(wrapper.findAll('.slip li .spoken').map((s) => s.text())).toEqual([
      'Salz',
      'Zwiebel, 1',
      'Rote Linsen, gewaschen, optional, 250 g',
    ])
    // Each with what it needs, as the slip says it.
    expect(
      wrapper
        .findAll('.steps li')
        .map((li) => li.findAll('.number, .text, .line').map((x) => x.text())),
    ).toEqual([
      ['1', 'Zwiebel schneiden.', '1 Zwiebel'],
      ['2', 'Köcheln lassen.', '250 g Rote Linsen (optional)'],
    ])
    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.get('a.edit').attributes('href')).toBe('/recipes/r1/edit')
    expect(wrapper.find('.draft').exists()).toBe(false)
  })

  it('shows the amounts of slip and steps for the same chosen servings', async () => {
    fake.services.recipes.get.mockResolvedValue(curry())
    const { wrapper } = await mountView()

    await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')

    expect(wrapper.findAll('.slip .quantity').map((q) => q.text())).toEqual(['1¼', '313 g'])
    expect(wrapper.findAll('.steps .line b').map((b) => b.text())).toEqual(['1¼', '313 g'])
    expect(wrapper.get('.scaled').text()).toBe('Mengen für 5 statt 4 Portionen')
  })

  it('shows the image of the recipe, in a higher frame', async () => {
    const image = makeRecipeImage({ id: 'i1' })
    fake.services.recipes.get.mockResolvedValue(curry({ image, imageSeq: 9 }))

    const { wrapper } = await mountView()

    const img = wrapper.get('.head img')
    expect(img.attributes('src')).toBe('/api/v1/recipes/r1/images/i1/large')
    expect(img.attributes('alt')).toBe('Bild zu Linsencurry')
    expect(wrapper.get('.head .picture').classes()).toContain('picture--photo')
    expect(wrapper.get('header.top').classes()).toContain('top--photo')
  })

  it('stays as it was without an image', async () => {
    fake.services.recipes.get.mockResolvedValue(curry())

    const { wrapper } = await mountView()

    expect(wrapper.find('.head img').exists()).toBe(false)
    expect(wrapper.get('.head .picture').classes()).not.toContain('picture--photo')
    expect(wrapper.get('header.top').classes()).not.toContain('top--photo')
  })

  it('shows the copy on this device at once and then the fresh one', async () => {
    fake.storage.readRecipes.mockResolvedValue([curry({ title: 'Alt' })])
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValue(answer.promise)

    const { wrapper } = await mountView()
    expect(wrapper.get('h1').text()).toBe('Alt')

    answer.resolve(curry({ serverSeq: 2 }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Linsencurry')
  })

  it('shows the copy on this device offline', async () => {
    fake.storage.readRecipes.mockResolvedValue([curry()])
    fake.services.recipes.get.mockRejectedValue(new ApiError('NETWORK'))

    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('Linsencurry')
    expect(wrapper.find('.missing').exists()).toBe(false)
  })

  it('says so when it is not on this device and cannot load, and loads with the connection', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    fake.services.recipes.get.mockRejectedValue(new ApiError('NETWORK'))

    const { wrapper } = await mountView()

    expect(wrapper.get('.missing p').text()).toBe(
      'Dieses Rezept ist nicht auf diesem Gerät. Mit Verbindung lädt es.',
    )

    fake.services.recipes.get.mockResolvedValue(curry())
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Linsencurry')
  })

  it('says when the recipe is gone, removes the copy and leads to the list', async () => {
    fake.storage.readRecipes.mockResolvedValue([curry()])
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))

    const { wrapper } = await mountView()

    expect(wrapper.get('.missing p').text()).toBe('Dieses Rezept gibt es nicht mehr')
    expect(wrapper.get('.missing a').attributes('href')).toBe('/recipes')
    expect(wrapper.find('a.edit').exists()).toBe(false)
    expect(fake.stores.recipes.get('r1')).toBeNull()
  })

  it('offers to go on with unsaved changes on this device', async () => {
    fake.storage.readRecipes.mockResolvedValue([curry()])
    fake.storage.readRecipeDrafts.mockResolvedValue([draftOf('r1', 1)])
    fake.services.recipes.get.mockResolvedValue(curry())

    const { wrapper } = await mountView()

    expect(wrapper.get('.draft span').text()).toBe('Ungespeicherte Änderungen auf diesem Gerät')
    expect(wrapper.get('.draft a').text()).toBe('Weiterschreiben')
    expect(wrapper.get('.draft a').attributes('href')).toBe('/recipes/r1/edit')
    // The page shows the saved version.
    expect(wrapper.get('h1').text()).toBe('Linsencurry')
  })

  it('says nothing of a draft that says what the recipe says', async () => {
    // Opened in the editor and left without its leave guard (the app was closed).
    fake.storage.readRecipes.mockResolvedValue([curry()])
    fake.storage.readRecipeDrafts.mockResolvedValue([
      { ...draftOf('r1', 1), content: contentOf(curry()) },
    ])
    fake.services.recipes.get.mockResolvedValue(curry())

    const { wrapper } = await mountView()

    expect(wrapper.find('.draft').exists()).toBe(false)
  })

  it('offers to go on with a draft that only holds a typed line', async () => {
    fake.storage.readRecipes.mockResolvedValue([curry()])
    fake.storage.readRecipeDrafts.mockResolvedValue([
      {
        ...draftOf('r1', 1),
        content: contentOf(curry()),
        editor: { v: 1, screen: 'steps', active: 0, line: '200 g Feta' },
      },
    ])
    fake.services.recipes.get.mockResolvedValue(curry())

    const { wrapper } = await mountView()

    expect(wrapper.find('.draft').exists()).toBe(true)
    // A plain hint, not read out when the page opens.
    expect(wrapper.get('.draft').attributes('role')).toBeUndefined()
  })

  it('offers to try again when loading fails online', async () => {
    fake.services.recipes.get.mockRejectedValueOnce(new ApiError('INTERNAL', 500))

    const { wrapper } = await mountView()

    expect(wrapper.find('.missing').exists()).toBe(false)
    expect(textOf(wrapper.find('[role="alert"]').element)).toContain(
      'Das Rezept konnte nicht geladen werden.',
    )

    fake.services.recipes.get.mockResolvedValue(curry())
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Linsencurry')
  })

  describe('another recipe in the same page', () => {
    // The router keeps the page when only the ID changes, e.g. back from
    // a recipe saved as a new one to the one it came from.
    const soup = () =>
      curry({
        id: 'r2',
        title: 'Kürbissuppe',
        author: { id: 'u2', displayName: 'Tom', avatarUrl: null },
      })

    it('shows the recipe of each ID', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry()])
      fake.services.recipes.get.mockImplementation(async (id) => (id === 'r1' ? curry() : soup()))
      const { wrapper } = await mountView()
      expect(wrapper.get('h1').text()).toBe('Linsencurry')

      await wrapper.setProps({ id: 'r2' })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Kürbissuppe')
      expect(wrapper.find('a.edit').exists()).toBe(false)

      await wrapper.setProps({ id: 'r1' })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Linsencurry')
      expect(wrapper.get('a.edit').attributes('href')).toBe('/recipes/r1/edit')
    })

    it('shows no recipe of another ID when this one is gone', async () => {
      fake.services.recipes.get.mockImplementation(async (id) => {
        if (id === 'r2') return soup()
        throw new ApiError('RECIPE_NOT_FOUND', 404)
      })
      const { wrapper } = await mountView('r2')
      expect(wrapper.get('h1').text()).toBe('Kürbissuppe')

      await wrapper.setProps({ id: 'r1' })
      await flushPromises()

      expect(wrapper.get('.missing p').text()).toBe('Dieses Rezept gibt es nicht mehr')
      expect(wrapper.text()).not.toContain('Kürbissuppe')
    })

    it('drops an answer for the ID it showed before', async () => {
      const late = deferred<Recipe>()
      fake.services.recipes.get.mockImplementation((id) =>
        id === 'r1' ? late.promise : Promise.resolve(soup()),
      )
      const { wrapper } = await mountView()

      await wrapper.setProps({ id: 'r2' })
      await flushPromises()
      late.resolve(curry({ author: { id: 'u2', displayName: 'Tom', avatarUrl: null } }))
      await flushPromises()

      expect(wrapper.get('h1').text()).toBe('Kürbissuppe')
    })
  })

  it('opens a draft never saved in the editor instead', async () => {
    fake.storage.readRecipeDrafts.mockResolvedValue([draftOf('d1', null)])

    const { router } = await mountView('d1')

    expect(router.currentRoute.value.fullPath).toBe('/recipes/d1/edit')
    expect(fake.services.recipes.get).not.toHaveBeenCalled()
  })

  it('offers neither editing nor deleting for a recipe of someone else', async () => {
    fake.services.recipes.get.mockResolvedValue(
      curry({ author: { id: 'u2', displayName: 'Tom', avatarUrl: null } }),
    )

    await fake.stores.auth.load()

    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('Linsencurry')
    expect(wrapper.find('a.edit').exists()).toBe(false)
    await wrapper.get('[aria-haspopup="menu"]').trigger('click')
    expect(wrapper.findAll('[role="menuitem"] .label').map((l) => l.text())).toEqual([
      'Kopieren und anpassen',
    ])
    // Its author instead of who sees it; the way back stays.
    expect(wrapper.get('.author').text()).toContain('Tom')
    expect(wrapper.find('.visibility').exists()).toBe(false)
    expect(wrapper.get('header a').attributes('href')).toBe('/recipes')
    expect(wrapper.get('header a').attributes('aria-label')).toBe('Zurück zu den Rezepten')
  })

  it('keeps an h1 without a recipe', async () => {
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))

    const { wrapper } = await mountView()

    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual(['Rezepte'])
  })

  describe('servings', () => {
    const more = (wrapper: VueWrapper) =>
      wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
    const spoken = (wrapper: VueWrapper) => wrapper.findAll('.slip li .spoken').map((s) => s.text())

    it('scales the amounts and keeps the choice when the fresh recipe comes', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry()])
      const answer = deferred<Recipe>()
      fake.services.recipes.get.mockReturnValue(answer.promise)
      const { wrapper } = await mountView()

      await more(wrapper)
      await more(wrapper)
      expect(wrapper.get('.servings').text()).toBe('für 6 statt 4 Portionen')
      expect(spoken(wrapper)[1]).toBe('Zwiebel, 1½')

      answer.resolve(curry({ serverSeq: 2 }))
      await flushPromises()
      expect(wrapper.get('.servings').text()).toBe('für 6 statt 4 Portionen')
    })

    it('starts over when the fresh recipe is for other servings', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry()])
      const answer = deferred<Recipe>()
      fake.services.recipes.get.mockReturnValue(answer.promise)
      const { wrapper } = await mountView()
      await more(wrapper)

      answer.resolve(curry({ serverSeq: 2, servings: 2 }))
      await flushPromises()

      expect(wrapper.get('.servings').text()).toBe('für 2 Portionen')
      expect(spoken(wrapper)[1]).toBe('Zwiebel, 1')
    })

    it('starts over with another recipe', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry(), curry({ id: 'r2', title: 'Dal' })])
      fake.services.recipes.get.mockImplementation(async (id) => curry({ id }))
      const { wrapper } = await mountView()
      await more(wrapper)

      await wrapper.setProps({ id: 'r2' })
      await flushPromises()

      expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')

      // Back: the choice for the first one is gone too.
      await wrapper.setProps({ id: 'r1' })
      await flushPromises()
      expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')
    })

    it('has the servings of a recipe the store knows in its first render', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry({ servings: 6 })])
      fake.services.recipes.get.mockReturnValue(deferred<Recipe>().promise)
      await fake.stores.recipes.loadLocal()

      const wrapper = mount(RecipeReadView, {
        props: { id: 'r1' },
        global: { plugins: [createAppI18n(['de'], null), createTestRouter(), fake.pinia] },
      })

      expect(wrapper.get('.servings').text()).toBe('für 6 Portionen')
      wrapper.unmount()
    })
  })

  describe('on the desktop', () => {
    const SOMEONE = { id: 'u2', displayName: 'Tom', avatarUrl: null }
    /** Whether `first` comes before `second` in the document. */
    const before = (first: Element, second: Element) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
    /** Puts an element, which has no place in jsdom, at this height of the window. */
    const placeAt = (element: Element, top: () => number) => {
      element.getBoundingClientRect = () => new DOMRect(300, top(), 44, 44)
    }

    it('has the actions of an own recipe with a word below its facts', async () => {
      stubMatchMedia(true)
      fake.storage.readRecipes.mockResolvedValue([curry()])
      fake.storage.readRecipeDrafts.mockResolvedValue([draftOf('r1', 1)])
      fake.services.recipes.get.mockResolvedValue(curry())

      const { wrapper } = await mountView()

      const edit = wrapper.get('a.edit')
      expect(edit.text()).toBe('Bearbeiten')
      expect(edit.attributes('aria-label')).toBeUndefined()
      expect(edit.attributes('href')).toBe('/recipes/r1/edit')
      expect(wrapper.find('header a.edit').exists()).toBe(false)
      expect(wrapper.findAll('[aria-haspopup="menu"]')).toHaveLength(1)
      // Read in the order one sees it in.
      const order = ['header a', 'h1', '.facts', 'a.edit', '.draft', '.slip', '.steps'].map(
        (selector) => wrapper.get(selector).element,
      )
      for (const [i, element] of order.slice(1).entries()) {
        expect(before(order[i]!, element)).toBe(true)
      }
    })

    it('asks before it deletes', async () => {
      stubMatchMedia(true)
      fake.services.recipes.get.mockResolvedValue(curry())
      const { wrapper } = await mountView()

      await askDelete(wrapper)

      expect(textOf(dialog()?.querySelector('h2'))).toBe('„Linsencurry“ löschen?')
    })

    it('drops the actions with a recipe that is gone, and with another one', async () => {
      stubMatchMedia(true)
      fake.storage.readRecipes.mockResolvedValue([curry()])
      const answer = deferred<Recipe>()
      fake.services.recipes.get.mockImplementation((id) =>
        id === 'r1' ? answer.promise : Promise.resolve(curry({ id, author: SOMEONE })),
      )
      const { wrapper } = await mountView()
      expect(wrapper.find('a.edit').exists()).toBe(true)

      await wrapper.setProps({ id: 'r2' })
      await flushPromises()
      expect(wrapper.find('a.edit').exists()).toBe(false)

      await wrapper.setProps({ id: 'r1' })
      await flushPromises()
      expect(wrapper.findAll('main a.edit')).toHaveLength(1)
      answer.reject(new ApiError('RECIPE_NOT_FOUND', 404))
      await flushPromises()
      expect(wrapper.find('a.edit').exists()).toBe(false)
      expect(wrapper.get('.missing p').text()).toBe('Dieses Rezept gibt es nicht mehr')
    })

    it('keeps servings, open menu and focus when the width of the window changes', async () => {
      const media = stubMatchMedia(false)
      // jsdom hides a popover, and what is hidden takes no focus.
      const showPopover = vi.fn(function (this: HTMLElement) {
        this.style.display = 'block'
      })
      Object.assign(HTMLElement.prototype, { showPopover, hidePopover: vi.fn() })
      fake.services.recipes.get.mockResolvedValue(curry())
      const { wrapper } = await mountView()
      await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
      const toggle = wrapper.get('[aria-haspopup="menu"]')
      placeAt(toggle.element, () => 100)
      await toggle.trigger('click')
      await flushPromises()
      const item = wrapper.get('[role="menuitem"]').element
      expect(document.activeElement).toBe(item)
      expect(showPopover).toHaveBeenCalledTimes(1)

      for (const [desktop, place] of [
        [true, 'main'],
        [false, 'header'],
      ] as const) {
        showPopover.mockClear()
        media.change(desktop)
        await flushPromises()

        // The move took the menu out of the top layer.
        expect(showPopover).toHaveBeenCalledTimes(1)
        expect(toggle.attributes('aria-expanded')).toBe('true')
        expect(wrapper.find(`${place} a.edit`).exists()).toBe(true)
        expect(wrapper.findAll('a.edit')).toHaveLength(1)
        expect(wrapper.get('[role="menuitem"]').element).toBe(item)
        expect(document.activeElement).toBe(item)
        expect(wrapper.findAll('.slip')).toHaveLength(1)
        expect(wrapper.findAll('h1')).toHaveLength(1)
        expect(wrapper.get('.servings').text()).toBe('für 5 statt 4 Portionen')
      }
    })

    it('closes the menu when its button is out of sight after the change', async () => {
      const media = stubMatchMedia(false)
      fake.services.recipes.get.mockResolvedValue(curry())
      const { wrapper } = await mountView()
      const toggle = wrapper.get<HTMLButtonElement>('[aria-haspopup="menu"]')
      // Scrolled down: in the bar that stays, then below the facts above.
      let top = 10
      placeAt(toggle.element, () => top)
      await toggle.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[role="menuitem"]').element)
      const focus = vi.spyOn(toggle.element, 'focus')

      top = -600
      media.change(true)
      await flushPromises()

      expect(wrapper.find('[role="menu"]').exists()).toBe(false)
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(toggle.element)
      // The page must not jump up to the button.
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
      // The next press counts, it does not only close the menu.
      const more = wrapper.get('[aria-label="Eine Portion mehr"]')
      await more.trigger('pointerdown')
      await more.trigger('click')
      expect(wrapper.get('.servings').text()).toBe('für 5 statt 4 Portionen')
    })

    it('has no green bar when the title has scrolled away, unlike the phone', async () => {
      const media = stubMatchMedia(false)
      fake.services.recipes.get.mockResolvedValue(curry())
      const { wrapper } = await mountView()
      const header = wrapper.get('header')
      placeAt(header.element, () => 0)
      placeAt(wrapper.get('.head').element, () => -300)
      document.dispatchEvent(new Event('scroll'))
      await vi.waitFor(() => expect(header.classes()).toContain('top--bar'))

      media.change(true)
      await flushPromises()

      expect(header.classes()).not.toContain('top--bar')
    })

    it('leaves the focus alone where it is not on the actions', async () => {
      const media = stubMatchMedia(false)
      fake.services.recipes.get.mockResolvedValue(curry())
      const { wrapper } = await mountView()
      const more = wrapper.get<HTMLButtonElement>('[aria-label="Eine Portion mehr"]').element
      more.focus()

      media.change(true)
      await flushPromises()

      expect(document.activeElement).toBe(more)
    })
  })

  describe('deleting', () => {
    beforeEach(() => {
      fake.services.recipes.get.mockResolvedValue(curry())
    })

    it('asks first, names the households, deletes and goes to the list', async () => {
      fake.services.recipes.remove.mockResolvedValue(undefined)
      const { wrapper, router } = await mountView()

      await askDelete(wrapper)

      expect(textOf(dialog()?.querySelector('h2'))).toBe('„Linsencurry“ löschen?')
      expect(textOf(dialog()?.querySelector('.message-text'))).toBe(
        'Auch weg für alle in WG Kaiserstraße und Familie, auch wenn sie es gemerkt haben. Auf Geräten ohne Verbindung verschwindet es erst mit der nächsten Verbindung. Kopien von anderen bleiben. Das lässt sich nicht rückgängig machen.',
      )

      dialog()!.querySelector<HTMLButtonElement>('.confirm')!.click()
      await flushPromises()

      expect(fake.services.recipes.remove).toHaveBeenCalledWith('r1')
      expect(fake.stores.recipes.get('r1')).toBeNull()
      expect(router.currentRoute.value.name).toBe('recipes')
      expect(toasts().map((x) => [x.text, x.detail])).toEqual([
        ['Gelöscht', '„Linsencurry“ ist weg.'],
      ])
    })

    it('goes to the list also when the fresh copy has not come yet', async () => {
      fake.storage.readRecipes.mockResolvedValue([curry()])
      fake.services.recipes.get.mockReturnValue(deferred<Recipe>().promise)
      fake.services.recipes.remove.mockResolvedValue(undefined)
      const { wrapper, router } = await mountView()

      await askDelete(wrapper)
      dialog()!.querySelector<HTMLButtonElement>('.confirm')!.click()
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('recipes')
      expect(dialog()).toBeNull()
    })

    it('names no one for a private recipe', async () => {
      fake.services.recipes.get.mockResolvedValue(curry({ visibility: 'private' }))
      const { wrapper } = await mountView()

      await askDelete(wrapper)

      expect(textOf(dialog()?.querySelector('.message-text'))).toBe(
        'Das lässt sich nicht rückgängig machen.',
      )
    })

    it('keeps the recipe on "Behalten"', async () => {
      const { wrapper, router } = await mountView()

      await askDelete(wrapper)
      dialog()!.querySelector<HTMLButtonElement>('.cancel')!.click()
      await flushPromises()

      expect(dialog()).toBeNull()
      expect(fake.services.recipes.remove).not.toHaveBeenCalled()
      expect(router.currentRoute.value.name).toBe('recipe')
    })

    it('is locked offline', async () => {
      const { wrapper } = await mountView()
      await goOffline()

      await askDelete(wrapper)

      const confirm = dialog()!.querySelector<HTMLButtonElement>('.confirm')!
      expect(confirm.disabled).toBe(true)
      expect(textOf(dialog())).toContain('Geht nur mit Internetverbindung.')
    })

    it('stays open with the error when deleting fails', async () => {
      fake.services.recipes.remove.mockRejectedValue(new ApiError('INTERNAL', 500))
      const { wrapper, router } = await mountView()

      await askDelete(wrapper)
      dialog()!.querySelector<HTMLButtonElement>('.confirm')!.click()
      await flushPromises()

      expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull()
      expect(fake.stores.recipes.get('r1')).not.toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe')
    })
  })
})
