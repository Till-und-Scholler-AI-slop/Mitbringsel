import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { useToastsStore } from '@/stores/toasts'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// "Merken" on the recipe view (#285, A11): the button for someone else's
// recipe. What the collection makes of it is in stores/__tests__/recipes.spec.ts.

const ME = 'u1'
const OFFLINE = 'Offline. Merken geht wieder mit Verbindung.'
const SERVER_ERROR = 'Etwas ist schiefgelaufen.'
const UNREACHABLE = 'Der Server ist nicht erreichbar.'

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: 'u2', displayName: 'Tom', avatarUrl: null },
    title: 'Linsencurry',
    ...overrides,
  })
}

let fake: FakeStoresContext

beforeEach(async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.get.mockResolvedValue(curry())
  fake.services.recipes.save.mockResolvedValue(undefined)
  fake.services.recipes.unsave.mockResolvedValue(undefined)
  await fake.stores.auth.load()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

async function mountView(locale: Locale = 'de') {
  const router = createTestRouter()
  await router.push({ name: 'recipe', params: { id: 'r1' } })
  const wrapper = mount(RecipeReadView, {
    props: { id: 'r1' },
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const button = (w: VueWrapper) => w.get<HTMLButtonElement>('button[aria-pressed]')
const isSaved = (w: VueWrapper) => button(w).attributes('aria-pressed') === 'true'
const announced = (w: VueWrapper) => w.get('header > .actions > .sr-only[role="status"]').text()
const error = (w: VueWrapper) => w.find('header [role="alert"], main .save [role="alert"]')
const toasts = () => useToastsStore(fake.pinia).toasts

async function press(w: VueWrapper) {
  await button(w).trigger('click')
  await flushPromises()
}

async function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  await flushPromises()
}

describe('RecipeReadView, saving', () => {
  it.each([
    ['de', 'Merken', 'Gemerkt', 'Nicht mehr gemerkt'],
    ['en', 'Save', 'Saved', 'No longer saved'],
  ] as const)(
    'saves and unsaves with one name and says so once (%s)',
    async (locale, name, added, removed) => {
      const w = await mountView(locale)
      expect(button(w).attributes('aria-label')).toBe(name)
      expect(isSaved(w)).toBe(false)
      expect(button(w).get('svg').attributes('fill')).toBe('none')
      expect(announced(w)).toBe('')

      await press(w)

      expect(fake.services.recipes.save.mock.calls).toEqual([['r1']])
      expect(isSaved(w)).toBe(true)
      expect(button(w).attributes('aria-label')).toBe(name)
      expect(button(w).get('svg').attributes('fill')).toBe('currentColor')
      expect(announced(w)).toBe(added)
      expect(toasts()).toEqual([])

      await press(w)

      // The page stays as it is.
      expect(fake.services.recipes.unsave.mock.calls).toEqual([['r1']])
      expect(isSaved(w)).toBe(false)
      expect(announced(w)).toBe(removed)
      expect(w.get('h1').text()).toBe('Linsencurry')
      expect(fake.services.recipes.get).toHaveBeenCalledTimes(1)
    },
  )

  it('shows a recipe that is saved already', async () => {
    fake.services.recipes.get.mockResolvedValue(curry({ saved: true }))

    const w = await mountView()

    expect(isSaved(w)).toBe(true)
  })

  it('is not there for an own recipe, also not while a deleted one goes away', async () => {
    fake.services.recipes.get.mockResolvedValue(
      curry({ author: { id: ME, displayName: 'Lena', avatarUrl: null } }),
    )
    fake.services.recipes.remove.mockResolvedValue(undefined)
    const w = await mountView()
    expect(w.find('button[aria-pressed]').exists()).toBe(false)

    await fake.stores.recipes.remove('r1')
    await flushPromises()

    expect(w.get('h1').text()).toBe('Linsencurry')
    expect(w.find('button[aria-pressed]').exists()).toBe(false)
  })

  it('is not there for an own recipe while signing out', async () => {
    fake.services.recipes.get.mockResolvedValue(
      curry({ author: { id: ME, displayName: 'Lena', avatarUrl: null } }),
    )
    const w = await mountView()

    // Both stores are empty before the login page is there.
    await fake.stores.recipes.remove('r1')
    fake.stores.auth.user = null
    await flushPromises()

    expect(w.get('h1').text()).toBe('Linsencurry')
    expect(w.find('button[aria-pressed]').exists()).toBe(false)
  })

  it('sends one request for two quick taps and keeps the focus', async () => {
    const answer = deferred<void>()
    fake.services.recipes.save.mockReturnValue(answer.promise)
    const w = await mountView()
    button(w).element.focus()

    await button(w).trigger('click')
    await button(w).trigger('click')

    expect(fake.services.recipes.save).toHaveBeenCalledTimes(1)
    expect(button(w).attributes()).toMatchObject({ 'aria-busy': 'true', 'aria-disabled': 'true' })
    expect(button(w).attributes('disabled')).toBeUndefined()
    // Not before the server says so.
    expect(isSaved(w)).toBe(false)

    answer.resolve()
    await flushPromises()

    expect(isSaved(w)).toBe(true)
    expect(button(w).attributes('aria-busy')).toBeUndefined()
    expect(document.activeElement).toBe(button(w).element)
    expect(fake.services.recipes.unsave).not.toHaveBeenCalled()
  })

  it.each([
    ['TOO_MANY_RECIPE_SAVES', 409, 'Du hast schon 500 Rezepte gemerkt.'],
    ['RECIPE_NOT_FOUND', 404, 'Dieses Rezept gibt es nicht (mehr)'],
  ])('says at the button why it failed and leaves the page (%s)', async (code, status, text) => {
    fake.services.recipes.save.mockRejectedValueOnce(new ApiError(code, status))
    const w = await mountView()

    await press(w)

    expect(error(w).text()).toContain(text)
    expect(isSaved(w)).toBe(false)
    expect(announced(w)).toBe('')
    expect(toasts()).toEqual([])
    expect(w.get('h1').text()).toBe('Linsencurry')

    await press(w)
    expect(error(w).exists()).toBe(false)
    expect(isSaved(w)).toBe(true)
  })

  it('takes the error on the phone away with a tap elsewhere or Escape', async () => {
    fake.services.recipes.save.mockRejectedValue(new ApiError('INTERNAL', 500))
    const w = await mountView()

    await press(w)
    await button(w).trigger('pointerup')
    expect(error(w).exists()).toBe(true)
    await w.get('h1').trigger('pointerup')
    expect(error(w).exists()).toBe(false)

    await press(w)
    await button(w).trigger('keydown', { key: 'Escape' })
    expect(error(w).exists()).toBe(false)
  })

  it('leaves the error on the phone while one scrolls', async () => {
    fake.services.recipes.save.mockRejectedValue(new ApiError('INTERNAL', 500))
    const w = await mountView()
    await press(w)

    // What a finger that scrolls ends with.
    await w.get('h1').trigger('pointerdown')
    await w.get('h1').trigger('pointercancel')

    expect(error(w).exists()).toBe(true)
  })

  it('takes the message on the phone away when the focus moves on', async () => {
    fake.services.recipes.save.mockRejectedValue(new ApiError('INTERNAL', 500))
    const w = await mountView()
    const elsewhere = w.get<HTMLAnchorElement>('header a.back').element
    button(w).element.focus()
    await press(w)
    expect(error(w).exists()).toBe(true)

    // The focus is lost, but nothing else has it (the window, a move).
    button(w).element.blur()
    button(w).element.focus()
    await flushPromises()
    expect(error(w).exists()).toBe(true)

    elsewhere.focus()
    await flushPromises()
    expect(error(w).exists()).toBe(false)

    await setOnline(false)
    button(w).element.focus()
    await press(w)
    expect(w.get('.save .reason').isVisible()).toBe(true)
    elsewhere.focus()
    await flushPromises()
    expect(w.get('.save .reason').isVisible()).toBe(false)
  })

  it('is locked offline, with the reason, and works again with the connection', async () => {
    const w = await mountView()
    button(w).element.focus()
    await setOnline(false)

    const reason = w.get(`[id="${button(w).attributes('aria-describedby')}"]`)
    expect(button(w).attributes('aria-disabled')).toBe('true')
    expect(reason.text()).toBe(OFFLINE)
    // On the phone one sees it after a tap.
    expect(reason.isVisible()).toBe(false)
    await press(w)
    expect(reason.isVisible()).toBe(true)
    expect(fake.services.recipes.save).not.toHaveBeenCalled()

    await setOnline(true)

    expect(document.activeElement).toBe(button(w).element)
    expect(button(w).attributes('aria-disabled')).toBeUndefined()
    expect(button(w).attributes('aria-describedby')).toBeUndefined()
    expect(w.text()).not.toContain(OFFLINE)
    await press(w)
    expect(isSaved(w)).toBe(true)
  })

  it('drops the error of a lost connection once it is back', async () => {
    fake.services.recipes.save.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    const w = await mountView()
    await press(w)
    await setOnline(false)
    expect(error(w).text()).toContain('Der Server ist nicht erreichbar.')

    await setOnline(true)

    expect(error(w).exists()).toBe(false)
  })

  // Without an answer it may have worked all the same.
  it.each([
    [false, 'INTERNAL', '„Linsencurry“ wurde nicht gemerkt.', SERVER_ERROR],
    [true, 'INTERNAL', '„Linsencurry“ ist weiter gemerkt.', SERVER_ERROR],
    [false, ERROR_CODE_NETWORK, 'Unklar, ob „Linsencurry“ gemerkt ist.', UNREACHABLE],
    [true, ERROR_CODE_NETWORK, 'Unklar, ob „Linsencurry“ gemerkt ist.', UNREACHABLE],
  ])(
    'says in a toast that it failed when the page is left (saved: %s, %s)',
    async (saved, code, text, detail) => {
      const answer = deferred<void>()
      fake.services.recipes.save.mockReturnValue(answer.promise)
      fake.services.recipes.unsave.mockReturnValue(answer.promise)
      fake.services.recipes.get.mockResolvedValue(curry({ saved }))
      const w = await mountView()
      await press(w)

      w.unmount()
      answer.reject(new ApiError(code))
      await flushPromises()

      expect(toasts().map((x) => [x.kind, x.text, x.detail])).toEqual([['error', text, detail]])
    },
  )

  it('starts over with another recipe, also back to the one still on its way', async () => {
    const answer = deferred<void>()
    let saved = false
    fake.services.recipes.save.mockReturnValue(answer.promise)
    fake.services.recipes.get.mockImplementation((id) =>
      Promise.resolve(curry({ id, saved: id === 'r1' && saved })),
    )
    const w = await mountView()
    await press(w)

    await w.setProps({ id: 'r2' })
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBeUndefined()

    await w.setProps({ id: 'r1' })
    await flushPromises()
    saved = true
    answer.resolve()
    await flushPromises()

    expect(isSaved(w)).toBe(true)
  })

  it('stands with its word below the facts on the desktop, with the reason beside it', async () => {
    stubMatchMedia(true)
    const w = await mountView()

    expect(w.findAll('button[aria-pressed]')).toHaveLength(1)
    expect(w.get('main .actions-place button[aria-pressed]').text()).toBe('Merken')
    expect(button(w).attributes('aria-label')).toBeUndefined()

    await setOnline(false)
    expect(w.get('main .save .reason').isVisible()).toBe(true)
  })

  it('keeps button, error and focus when the width of the window changes', async () => {
    const media = stubMatchMedia(false)
    fake.services.recipes.save.mockRejectedValue(new ApiError('INTERNAL', 500))
    const w = await mountView()
    const element = button(w).element
    element.focus()
    await press(w)

    for (const [desktop, place] of [
      [true, 'main'],
      [false, 'header'],
    ] as const) {
      media.change(desktop)
      await flushPromises()

      expect(w.get(`${place} button[aria-pressed]`).element).toBe(element)
      expect(document.activeElement).toBe(element)
      expect(w.find(`${place} .save [role="alert"]`).exists()).toBe(true)
    }
  })

  it('answers after the width changed while the request ran', async () => {
    const media = stubMatchMedia(false)
    const answer = deferred<void>()
    fake.services.recipes.save.mockReturnValue(answer.promise)
    const w = await mountView()
    await press(w)

    media.change(true)
    answer.resolve()
    await flushPromises()

    expect(isSaved(w)).toBe(true)
    expect(w.get('main button[aria-pressed]').text()).toBe('Merken')
  })
})
