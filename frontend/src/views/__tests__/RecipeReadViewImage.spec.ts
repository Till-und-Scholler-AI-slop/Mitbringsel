import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import { useRecipeImageResults } from '@/composables/useRecipeImageResults'
import { UNREAD_MS } from '@/composables/useUnreadPause'
import { createAppI18n } from '@/i18n'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { ImageChange, ImageEntry } from '@/services/recipeImageChange'
import { useToastsStore } from '@/stores/toasts'
import { makeNewImage, makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stopReadingClock, tap as tapOn } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeImage, RecipeImageState } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// The image of an own recipe that is not on the server yet, on the page of
// the recipe (#285, step 7): mark, card, both questions, focus and what is
// announced, with the real store and the part of the app that tells how
// sending ended.

const ME = 'u1'
const OLD = makeRecipeImage({ id: 'old' })
const MINE = makeRecipeImage({ id: 'mine' })
const THEIRS = makeRecipeImage({ id: 'theirs' })

// Windows and the card take no answer at first (useUnreadPause).
let clock: ReturnType<typeof stopReadingClock>
let fake: FakeStoresContext
let wrapper: VueWrapper | undefined
let device: Map<string, ImageEntry>
let server: Recipe
// Any write of an image waits for this one.
let answer: ReturnType<typeof deferred<RecipeImageState>>

const recipe = (image: RecipeImage | null, imageSeq = 1) =>
  makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    image,
    imageSeq,
  })

const base = { image: OLD, imageSeq: 1 }
const newImage = (more: Partial<ReturnType<typeof makeNewImage>> = {}) =>
  makeNewImage({ image: MINE, base, ...more })
const stamp = { key: 'k', changedAt: '2026-01-02T10:00:00Z', base }
const removal: ImageChange = { ...stamp, kind: 'removed', image: null }

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

beforeEach(() => {
  clock = stopReadingClock()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  Object.assign(URL, { createObjectURL: () => 'blob:mine', revokeObjectURL: vi.fn() })
  device = new Map()
  server = recipe(OLD)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.get.mockImplementation(async () => structuredClone(server))
  answer = deferred()
  fake.services.recipes.putImage.mockImplementation((_id, _upload, options) => {
    const aborted = new Promise<never>((_, reject) =>
      options?.signal?.addEventListener('abort', () => reject(new ApiError(ERROR_CODE_NETWORK))),
    )
    options?.onProgress?.(60)
    return Promise.race([answer.promise, aborted])
  })
  fake.services.recipes.removeImage.mockImplementation(() => answer.promise)
  // A device that keeps what it is given.
  fake.storage.readRecipeImages.mockImplementation(async () => [...device.values()])
  fake.storage.updateRecipeImage.mockImplementation(async (_user, id, change) => {
    const next = change(device.get(id))
    if (next) device.set(id, next)
    else device.delete(id)
    return true
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
  document.body.innerHTML = ''
})

async function mountPage(waiting?: ImageChange) {
  if (waiting) device.set('r1', { id: 'r1', attempts: [], waiting })
  const router = createTestRouter()
  await router.push('/recipes/r1')
  const Page = defineComponent({
    setup() {
      useRecipeImageResults()
      return () => h(RecipeReadView, { id: 'r1' })
    },
  })
  wrapper = mount(Page, {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  // The user has looked at the page for a moment.
  clock.pass()
  return wrapper
}

const plain = (text: string | undefined) => text?.replace(/\s+/g, ' ').trim()
const mark = (w: VueWrapper) => {
  const found = w.find('.image-mark')
  return found.exists() ? plain(found.text()) : null
}
const card = (w: VueWrapper) => w.find('.waiting section')
const buttons = (w: VueWrapper) => card(w).findAll('a, button')
const labels = (w: VueWrapper) => (card(w).exists() ? buttons(w).map((b) => b.text()) : [])
const said = (w: VueWrapper) => w.get('.waiting [role="status"]').text()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const dialogButton = (text: string) =>
  [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.includes(text))!
// Once the window has been open for a moment.
async function answerWindow(text: string) {
  clock.pass()
  await tap(text)
}
const tap = (text: string) => tapOn(dialogButton(text))
const focus = () => plain(document.activeElement?.textContent ?? '')

// On the card, with a key.
async function press(w: VueWrapper, label: string) {
  const button = buttons(w).find((b) => b.text() === label)!
  ;(button.element as HTMLElement).focus()
  await button.trigger('click')
  await flushPromises()
}

async function answerWith(state: RecipeImageState | ApiError) {
  if (state instanceof ApiError) answer.reject(state)
  else answer.resolve(state)
  await flushPromises()
}

// Another tab changed what the device keeps, and this one reads it.
async function otherTab(waiting: ImageChange | undefined) {
  if (waiting) device.set('r1', { id: 'r1', attempts: [], waiting })
  else device.delete('r1')
  await fake.stores.recipes.startEdit('r1')
  await flushPromises()
}

// Another device was faster.
async function outdated(image: RecipeImage | null) {
  server = recipe(image, 7)
  await answerWith(new ApiError('RECIPE_IMAGE_OUTDATED', 409))
}

describe('RecipeReadView, image not sent yet', () => {
  it('has no mark and no card without one', async () => {
    const w = await mountPage()

    expect(mark(w)).toBeNull()
    expect(card(w).exists()).toBe(false)
  })

  it('shows the waiting image with its mark and card', async () => {
    const w = await mountPage(newImage())

    expect(w.get('.picture img').attributes('src')).toBe('blob:mine')
    expect(mark(w)).toBe('Bild wartet')
    expect(card(w).get('h2').text()).toBe('Bild noch nicht gesendet')
    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
  })

  it('shows the cover for a removal that waits', async () => {
    const w = await mountPage(removal)

    expect(w.find('.picture img').exists()).toBe(false)
    expect(mark(w)).toBe('Änderung wartet')
    expect(card(w).get('h2').text()).toBe('Änderung am Bild noch nicht gesendet')
  })

  it('offline it can only be thrown away, and says why', async () => {
    const w = await mountPage(newImage())
    setOnline(false)
    await flushPromises()

    expect(card(w).text()).toContain('Offline. Senden geht wieder mit Verbindung.')
    expect(buttons(w)[0]!.attributes('aria-disabled')).toBe('true')
    await press(w, 'Erneut versuchen')
    expect(fake.services.recipes.putImage).not.toHaveBeenCalled()
  })

  it('says that only this tab holds it', async () => {
    fake.storage.updateRecipeImage.mockResolvedValue(false)
    const w = await mountPage()
    await fake.stores.recipes.startEdit('r1')
    const { large, preview } = newImage()
    fake.stores.recipes.chooseImage('r1', { width: 1600, height: 1067, large, preview })
    fake.services.recipes.putImage.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    await fake.stores.recipes.saveDraft('r1')
    await flushPromises()

    expect(card(w).text()).toContain('Schließt du die App oder lädst sie neu, ist es weg.')
  })

  it('a new try shows how far it is, can only be stopped, and says when it is done', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')

    expect(mark(w)).toBe('Bild wird gesendet · 60 %')
    expect(labels(w)).toEqual(['Abbrechen'])
    expect(focus()).toBe('Abbrechen')
    expect(said(w)).toBe('Bild wird gesendet')

    await answerWith({ image: MINE, imageSeq: 2 })

    expect(mark(w)).toBeNull()
    expect(card(w).exists()).toBe(false)
    expect(said(w)).toBe('Die Änderung am Bild ist gesendet')
    // The button is gone: the focus must not fall back to the start.
    expect(document.activeElement?.tagName).toBe('H1')
  })

  it('stopped, it waits again', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    clock.pass()
    await press(w, 'Abbrechen')

    expect(mark(w)).toBe('Bild wartet')
    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
    expect(focus()).toBe('Erneut versuchen')
    expect(said(w)).toBe('Senden abgebrochen')
  })

  // "Abbrechen" takes the place of "Erneut versuchen", and the focus.
  it.each([
    ['tap', 1],
    ['Enter', 0],
  ])('a double %s on "Erneut versuchen" does not stop it again', async (_, detail) => {
    const w = await mountPage(newImage())
    await tapOn(buttons(w)[0]!.element, detail)
    clock.pass(UNREAD_MS - 1)
    await tapOn(buttons(w)[0]!.element, detail)
    expect(labels(w)).toEqual(['Abbrechen'])

    clock.pass(1)
    await tapOn(buttons(w)[0]!.element, detail)
    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
  })

  it('a tap on "Abbrechen" does not send it again if it has just failed', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    clock.pass(5_000)
    await answerWith(new ApiError(ERROR_CODE_NETWORK))
    await tapOn(buttons(w)[0]!.element)

    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
    expect(fake.services.recipes.putImage).toHaveBeenCalledOnce()
  })

  it('failed again, it says why, on the card and aloud', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    await answerWith(new ApiError('RATE_LIMITED', 429))

    expect(card(w).get('.failure').text()).toContain('Zu viele Anfragen.')
    expect(said(w)).toContain('Bild noch nicht gesendet. Zu viele Anfragen.')
    expect(focus()).toBe('Erneut versuchen')
    expect(useToastsStore(fake.pinia).toasts).toEqual([])
  })

  it('without space on the server it waits and can be tried again', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    await answerWith(new ApiError('RECIPE_IMAGE_NO_SPACE', 507))

    expect(mark(w)).toBe('Bild wartet')
    expect(card(w).get('.failure').text()).toBe(
      'Der Server hat gerade keinen Platz für neue Bilder. Versuche es später noch einmal.',
    )
    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
  })

  it('refused by the server, it cannot be tried again', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    await answerWith(new ApiError('RECIPE_IMAGE_INVALID', 400))

    expect(mark(w)).toBe('Nicht gesendet')
    expect(labels(w)).toEqual(['Anderes Bild wählen', 'Verwerfen'])
    expect(buttons(w)[0]!.attributes('href')).toBe('/recipes/r1/edit')
  })

  it('straight after saving the mark is enough, and stops it too', async () => {
    const w = await mountPage(newImage())
    void fake.stores.recipes.sendImage('r1')
    await flushPromises()

    expect(card(w).exists()).toBe(false)
    const stop = w.get('.image-mark button')
    expect(stop.attributes('aria-label')).toBe('Senden des Bildes abbrechen')
    ;(stop.element as HTMLElement).focus()
    await stop.trigger('click')
    await flushPromises()

    expect(mark(w)).toBe('Bild wartet')
    expect(focus()).toBe('Erneut versuchen')
  })

  it.each([
    ['tap', 1],
    ['Enter', 0],
  ])('a double %s on the mark does not answer on the card that comes up', async (_, detail) => {
    const w = await mountPage(newImage())
    void fake.stores.recipes.sendImage('r1')
    await flushPromises()
    await tapOn(w.get('.image-mark button').element, detail)
    clock.pass(UNREAD_MS - 1)
    await tapOn(buttons(w)[0]!.element, detail)
    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])

    clock.pass(1)
    await tapOn(buttons(w)[0]!.element, detail)
    expect(labels(w)).toEqual(['Abbrechen'])
  })

  it("shows someone else's recipe with the image it was loaded with", async () => {
    server = { ...recipe(OLD), author: { id: 'u2', displayName: 'Tom', avatarUrl: null } }
    const w = await mountPage()

    expect(w.get('.picture img').attributes('src')).toContain('/images/old/')
  })

  it('has one way to stop it: on the mark, or on the card while that is there', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')

    expect(labels(w)).toEqual(['Abbrechen'])
    expect(w.find('.image-mark button').exists()).toBe(false)
  })

  it('a removal can be stopped as well', async () => {
    fake.services.recipes.removeImage.mockImplementation(
      (_id, _seq, options) =>
        new Promise((_, reject) =>
          options?.signal?.addEventListener('abort', () =>
            reject(new ApiError(ERROR_CODE_NETWORK)),
          ),
        ),
    )
    const w = await mountPage(removal)
    await press(w, 'Erneut versuchen')
    clock.pass()
    await press(w, 'Abbrechen')

    expect(labels(w)).toEqual(['Erneut versuchen', 'Verwerfen'])
  })

  it('does not go on saying that it waits once another tab has sent it', async () => {
    const w = await mountPage(newImage())
    await press(w, 'Erneut versuchen')
    await answerWith(new ApiError('RATE_LIMITED', 429))
    expect(said(w)).toContain('Bild noch nicht gesendet')

    await otherTab(undefined)

    expect(card(w).exists()).toBe(false)
    expect(said(w)).toBe('')
  })

  describe('throwing it away', () => {
    it.each<[string, ImageChange, RecipeImage | null, string]>([
      ['over an image', newImage(), OLD, '„Linsencurry“ zeigt dann wieder das alte Bild.'],
      ['without one before', newImage(), null, '„Linsencurry“ zeigt dann wieder kein Bild.'],
      ['a removal', removal, OLD, '„Linsencurry“ zeigt es dann wieder.'],
      [
        'a crop',
        { ...stamp, kind: 'crop', image: { ...OLD, zoom: 2 } },
        OLD,
        '„Linsencurry“ zeigt dann wieder den alten.',
      ],
    ])('asks first and says what follows: %s', async (_, change, image, text) => {
      server = recipe(image)
      const w = await mountPage(change)
      await press(w, 'Verwerfen')

      expect(dialog()?.textContent).toContain(text)
      expect(mark(w)).not.toBeNull()
    })

    // The image it was for was replaced or removed on another device.
    it.each([
      ['removed', null],
      ['replaced', THEIRS],
    ])('says of a crop that nothing changes if its image was %s', async (_, image) => {
      server = recipe(image, 7)
      const w = await mountPage({ ...stamp, kind: 'crop', image: { ...OLD, zoom: 2 } })
      await press(w, 'Verwerfen')

      expect(dialog()?.textContent).toContain('Neuen Ausschnitt verwerfen?')
      expect(dialog()?.textContent).toContain('An „Linsencurry“ ändert sich nichts.')
    })

    it('takes no answer from the second tap of a double tap', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Verwerfen')
      clock.pass(UNREAD_MS - 1)
      await tap('Verwerfen')

      expect(dialog()?.textContent).toContain('Neues Bild verwerfen?')
      expect(device.get('r1')?.waiting).toBeDefined()

      clock.pass(1)
      await tap('Verwerfen')
      expect(dialog()).toBeNull()
      expect(device.get('r1')?.waiting).toBeUndefined()
    })

    it('can be closed at once', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Verwerfen')
      await tapOn(dialog()!.querySelector('.close')!)

      expect(dialog()).toBeNull()
      expect(mark(w)).toBe('Bild wartet')
    })

    it.each<[string, ImageChange | undefined]>([
      ['nothing waits any more', undefined],
      ['another image waits', newImage({ key: 'k2', image: THEIRS })],
      // It arrived, and only its crop waits now.
      ['only its crop waits', { ...stamp, key: 'change1', kind: 'crop', image: OLD }],
    ])('closes when %s, and throws nothing away', async (_, waiting) => {
      const w = await mountPage(newImage())
      await press(w, 'Verwerfen')
      expect(dialog()).not.toBeNull()

      await otherTab(waiting)

      expect(dialog()).toBeNull()
      expect(device.get('r1')?.waiting).toEqual(waiting)
    })

    it('stays open when the same image is read again', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Verwerfen')
      await otherTab(newImage())

      expect(dialog()).not.toBeNull()
    })

    it('shows the image of the server again', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Verwerfen')
      await answerWindow('Verwerfen')

      expect(dialog()).toBeNull()
      expect(mark(w)).toBeNull()
      expect(w.get('.picture img').attributes('src')).toContain('/images/old/')
      expect(device.get('r1')?.waiting).toBeUndefined()
      expect(said(w)).toBe('Verworfen')
      expect(document.activeElement?.tagName).toBe('H1')
    })
  })

  describe('changed on another device as well', () => {
    it('a stored conflict waits on the card and does not open by itself', async () => {
      const w = await mountPage(newImage({ conflict: { image: THEIRS, imageSeq: 7 } }))

      expect(dialog()).toBeNull()
      expect(card(w).get('h2').text()).toBe('Zwei Bilder, eins bleibt')
      expect(labels(w)).toEqual(['Ansehen'])

      await press(w, 'Ansehen')
      expect(dialog()?.textContent).toContain('Welches Bild soll bleiben?')
    })

    it('after a new try the question opens; closing it loses nothing', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Erneut versuchen')
      await outdated(THEIRS)

      expect(dialog()?.textContent).toContain('Du hast auf einem anderen Gerät auch ein neues Bild')

      dialog()!.close()
      await flushPromises()
      expect(labels(w)).toEqual(['Ansehen'])
      expect(focus()).toBe('Ansehen')
      expect(device.get('r1')?.waiting?.kind).toBe('new')
    })

    it('the one from this device is sent over the one that was seen', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Erneut versuchen')
      await outdated(THEIRS)
      answer = deferred()
      await answerWindow('Bild von diesem Gerät nehmen')

      expect(dialog()).toBeNull()
      expect(labels(w)).toEqual(['Abbrechen'])
      expect(focus()).toBe('Abbrechen')
      expect(fake.services.recipes.putImage.mock.lastCall?.[1].meta).toMatchObject({
        id: 'mine',
        baseSeq: 7,
      })
    })

    it('the other one ends the waiting, also offline', async () => {
      const w = await mountPage(newImage({ conflict: { image: THEIRS, imageSeq: 7 } }))
      server = recipe(THEIRS, 7)
      await fake.stores.recipes.fetch('r1')
      setOnline(false)
      await press(w, 'Ansehen')
      await answerWindow('Bild vom anderen Gerät nehmen')

      expect(card(w).exists()).toBe(false)
      expect(w.get('.picture img').attributes('src')).toContain('/images/theirs/')
      expect(said(w)).toBe('Die Änderung vom anderen Gerät bleibt')
      expect(fake.services.recipes.putImage).not.toHaveBeenCalled()
    })

    it.each(['Bild von diesem Gerät nehmen', 'Bild vom anderen Gerät nehmen'])(
      'the second tap of a double tap on "Ansehen" does not choose: %s',
      async (label) => {
        const w = await mountPage(newImage({ conflict: { image: THEIRS, imageSeq: 7 } }))
        await press(w, 'Ansehen')
        await tap(label)

        expect(dialog()).not.toBeNull()
        expect(device.get('r1')?.waiting).toBeDefined()
        expect(fake.services.recipes.putImage).not.toHaveBeenCalled()

        await answerWindow(label)
        expect(dialog()).toBeNull()
      },
    )

    it('a tap meant for "Abbrechen" does not choose when the question opens by itself', async () => {
      const w = await mountPage(newImage())
      await press(w, 'Erneut versuchen')
      clock.pass(5_000)
      await outdated(THEIRS)
      await tap('Bild vom anderen Gerät nehmen')

      expect(dialog()).not.toBeNull()
      expect(device.get('r1')?.waiting).toBeDefined()

      dialog()!.close()
      await flushPromises()
      expect(dialog()).toBeNull()
    })

    it.each<[string, ImageChange | undefined]>([
      ['it is settled', undefined],
      [
        'another image waits',
        newImage({ key: 'k2', image: OLD, conflict: { image: THEIRS, imageSeq: 7 } }),
      ],
      ['the other one changed again', newImage({ conflict: { image: null, imageSeq: 8 } })],
    ])('the question closes when %s', async (_, waiting) => {
      const w = await mountPage(newImage({ conflict: { image: THEIRS, imageSeq: 7 } }))
      await press(w, 'Ansehen')
      expect(dialog()).not.toBeNull()

      await otherTab(waiting)

      expect(dialog()).toBeNull()
      expect(device.get('r1')?.waiting).toEqual(waiting)
      expect(labels(w)).toEqual(waiting ? ['Ansehen'] : [])
    })

    it('offline the one from this device is locked', async () => {
      const w = await mountPage(newImage({ conflict: { image: THEIRS, imageSeq: 7 } }))
      setOnline(false)
      await press(w, 'Ansehen')
      await answerWindow('Bild von diesem Gerät nehmen')

      expect(dialogButton('Bild von diesem Gerät nehmen').getAttribute('aria-disabled')).toBe(
        'true',
      )
      expect(dialog()).not.toBeNull()
      expect(fake.services.recipes.putImage).not.toHaveBeenCalled()
    })

    it('card and question name the same if only the crop of the new image is open', async () => {
      const cropped = { ...MINE, zoom: 3 }
      const w = await mountPage(newImage({ conflict: { image: cropped, imageSeq: 7 } }))

      expect(card(w).get('h2').text()).toBe('Zwei Ausschnitte, einer bleibt')
      await press(w, 'Ansehen')
      expect(dialog()?.textContent).toContain('Welcher Ausschnitt soll bleiben?')
    })

    it('says "with or without" where one side has no image', async () => {
      const w = await mountPage(newImage({ conflict: { image: null, imageSeq: 7 } }))

      expect(card(w).get('h2').text()).toBe('Mit Bild oder ohne?')
    })
  })
})
