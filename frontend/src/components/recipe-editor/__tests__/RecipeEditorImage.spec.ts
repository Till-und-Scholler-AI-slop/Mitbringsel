import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { ShrinkResult, ShrunkPhoto } from '@/services/shrinkPhoto'
import { useToastsStore } from '@/stores/toasts'
import { makeRecipe, makeRecipeImage } from '@/test/fixtures'
import { deferred, stopReadingClock, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { RecipeContent, RecipeImage } from '@/types/api'

import { ing, mountEditor, storedDraft } from './editorHarness'

// The picture in the recipe editor and the sheet "Bild zum Rezept" (#285,
// ADR 0018): choose, crop, remove. How a photo is made smaller has its own
// spec; jsdom cannot decode one, so it is replaced here. Where the crop
// ends up on the screen is CSS and only seen in a browser.

const shrink = vi.hoisted(() => ({ photo: vi.fn<(file: Blob) => Promise<ShrinkResult>>() }))
vi.mock('@/services/shrinkPhoto', () => ({ shrinkPhoto: shrink.photo }))

const ME = 'u1'
const AT_END = { v: 1, screen: 'end', active: 0, line: '' }
const CURRY: Partial<RecipeContent> = {
  title: 'Linsencurry',
  steps: ['Zwiebel schneiden.'],
  ingredients: [ing('Zwiebel', 1, { quantity: 1 })],
}
const SERVER_IMAGE = makeRecipeImage({ id: 'i1', focusX: 0.2, focusY: 0.4, zoom: 2 })

const PHOTO: ShrunkPhoto = {
  width: 1600,
  height: 1200,
  large: new Uint8Array([1, 2]).buffer,
  preview: new Uint8Array([3]).buffer,
}

let fake: FakeStoresContext
let online: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  let urls = 0
  Object.assign(URL, { createObjectURL: () => `blob:${++urls}`, revokeObjectURL: () => {} })
  shrink.photo.mockReset().mockResolvedValue({ kind: 'ok', photo: PHOTO })
  fake = createFakeStores({ userId: ME })
  fake.storage.updateRecipeImage.mockResolvedValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const toasts = () => useToastsStore(fake.pinia).toasts
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const heading = () => textOf(dialog()?.querySelector('h2'))
const nameOf = (b: Element) => {
  const by = b.getAttribute('aria-labelledby')
  return b.getAttribute('aria-label') ?? textOf(by ? document.getElementById(by) : b)
}
const button = (name: string) =>
  [...(dialog() ?? document).querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => nameOf(b) === name,
  )!
const detailOf = (b: Element) =>
  textOf(document.getElementById(b.getAttribute('aria-describedby')!))
const slider = (name: string) =>
  document.querySelector<HTMLInputElement>(`dialog[open] input[type=range][aria-label="${name}"]`)!
const LEFT_RIGHT = 'Wichtigste Stelle, von links nach rechts'
const UP_DOWN = 'Wichtigste Stelle, von oben nach unten'
const said = () =>
  [LEFT_RIGHT, UP_DOWN, 'Näher'].map((n) => slider(n).getAttribute('aria-valuetext'))
const cropOf = (image: RecipeImage | null) =>
  image && { focusX: image.focusX, focusY: image.focusY, zoom: image.zoom }

async function click(el: HTMLElement, detail = 0) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
  await flushPromises()
}

async function press(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  document.activeElement!.dispatchEvent(event)
  await flushPromises()
  return event
}

/** The user picks `file` in the window of the system. */
async function pick(input: 'camera' | 'gallery' = 'gallery', file = new File(['x'], 'a.jpg')) {
  const field = document.querySelector<HTMLInputElement>(
    `input[type=file]${input === 'camera' ? '[capture]' : ':not([capture])'}`,
  )!
  // jsdom has no way to fill it; `value` of a file field can only be cleared.
  Object.defineProperty(field, 'files', { value: [file], configurable: true })
  field.dispatchEvent(new Event('change'))
  await flushPromises()
  return field
}

async function goOffline(offline: boolean) {
  online.mockReturnValue(!offline)
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'))
  await flushPromises()
}

/** The overview of a new recipe, or of a saved one with `image`. */
async function editor({
  image,
  withToasts = false,
}: { image?: RecipeImage | null; withToasts?: boolean } = {}) {
  const { recipes } = fake.stores
  if (image === undefined) {
    const draft = storedDraft(fake, CURRY, AT_END)
    return { id: draft.id, saved: null, ...(await mountEditor(fake, draft, 'de', { withToasts })) }
  }
  const author = { id: ME, displayName: 'Lena', avatarUrl: null }
  const saved = makeRecipe({ ...CURRY, id: 'r1', author, image, imageSeq: 5 } as never)
  fake.storage.readRecipes.mockResolvedValue([saved])
  fake.services.recipes.get.mockResolvedValue(saved)
  await recipes.loadLocal()
  const draft = (await recipes.startEdit('r1'))!
  return { id: 'r1', saved, ...(await mountEditor(fake, draft, 'de', { withToasts })) }
}

const open = (name = 'Bild hinzufügen') => click(button(name))
const editorImage = () => document.querySelector<HTMLImageElement>('.editor-picture img')
const draftImage = (id: string) => fake.stores.recipes.draftImage(id)

describe('RecipeEditor, choosing a picture', () => {
  it('opens the sheet from the cover, which says that it is optional', async () => {
    await editor()
    expect(textOf(document.querySelector('.editor-picture .optional'))).toBe('freiwillig')

    await open()

    expect(heading()).toBe('Bild zum Rezept')
    expect(textOf(dialog()!.querySelector('.without'))).toBe(
      'Ohne Bild ist die Farbfläche mit „Li“ zu sehen. Ein Rezept ist auch so fertig.',
    )
    expect(button('Ausschnitt anpassen')).toBeUndefined()
    expect(button('Bild entfernen')).toBeUndefined()
  })

  it('takes a photo into the draft and goes on to its crop', async () => {
    const { id } = await editor()
    await open()
    const file = new File(['x'], 'curry.jpg')

    await pick('gallery', file)

    expect(shrink.photo).toHaveBeenCalledExactlyOnceWith(file)
    expect(heading()).toBe('Ausschnitt')
    expect(said()).toEqual(['50 % von links', '50 % von oben', '1-fach'])
    expect(document.activeElement).toBe(slider(LEFT_RIGHT))
    // Taken already: closing the crop must not lose a photo.
    expect(draftImage(id).files?.large).toBe(PHOTO.large)

    await click(button('Schließen, ohne den Ausschnitt zu übernehmen'))
    expect(dialog()).toBeNull()
    expect(editorImage()?.src).toMatch(/^blob:/)
    expect(nameOf(document.querySelector('.editor-picture button')!)).toBe('Bild ändern')
    expect(document.querySelector('.editor-picture .optional')).toBeNull()
  })

  it('offers the camera only on a device with touch, and asks for the usual formats', async () => {
    await editor()
    await open()
    expect(button('Foto aufnehmen')).toBeUndefined()
    expect(button('Foto auswählen')).toBeDefined()
    document.body.innerHTML = ''

    stubMatchMedia(true)
    fake = createFakeStores({ userId: ME })
    await editor()
    // Both layouts match now; the button is the same.
    await open()
    expect(button('Aus der Galerie wählen')).toBeDefined()
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type=file]')]
    expect(inputs.map((i) => [i.accept, i.getAttribute('capture')])).toEqual([
      ['image/jpeg,image/png,image/webp', 'environment'],
      ['image/jpeg,image/png,image/webp', null],
    ])
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    await click(button('Foto aufnehmen'))
    expect(clicked.mock.contexts).toEqual([inputs[0]])
  })

  it('says that the photo is made smaller, with everything else off', async () => {
    const { id } = await editor()
    await open()
    const shrinking = deferred<ShrinkResult>()
    shrink.photo.mockReturnValue(shrinking.promise)

    await pick()

    expect(textOf(dialog()!.querySelector('[role=status]'))).toBe('Foto wird verkleinert …')
    expect(button('Foto auswählen').getAttribute('aria-disabled')).toBe('true')
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click')
    await click(button('Foto auswählen'))
    expect(clicked).not.toHaveBeenCalled()
    expect(draftImage(id).image).toBeNull()

    shrinking.resolve({ kind: 'ok', photo: PHOTO })
    await flushPromises()
    expect(heading()).toBe('Ausschnitt')
  })

  it('drops the photo when the sheet is closed before it is ready', async () => {
    const { id } = await editor()
    await open()
    const shrinking = deferred<ShrinkResult>()
    shrink.photo.mockReturnValue(shrinking.promise)
    await pick()

    await click(button('Schließen'))
    shrinking.resolve({ kind: 'ok', photo: PHOTO })
    await flushPromises()

    expect(draftImage(id).image).toBeNull()
    await open()
    expect(heading()).toBe('Bild zum Rezept')
    expect(dialog()!.querySelector('[role=status]')).toBeNull()
  })

  it.each([
    ['unreadable', 'Dieses Foto lässt sich nicht öffnen'],
    ['notPicture', 'Das ist kein Bild'],
  ] as const)('says that a file is %s and keeps the picture there was', async (kind, title) => {
    const { id } = await editor({ image: SERVER_IMAGE })
    await open('Bild ändern')
    shrink.photo.mockResolvedValue({ kind })

    await pick()

    expect(heading()).toBe('Bild zum Rezept')
    expect(textOf(dialog()!.querySelector('[role=alert] strong'))).toBe(title)
    expect(draftImage(id).image).toEqual(SERVER_IMAGE)
    expect(fake.stores.recipes.draft(id)?.imageChange).toBeUndefined()

    // The next one works, and the message is gone.
    shrink.photo.mockResolvedValue({ kind: 'ok', photo: PHOTO })
    await pick()
    await click(button('Zurück zu „Bild zum Rezept“'))
    expect(dialog()!.querySelector('[role=alert]')).toBeNull()
  })

  it('can choose the same file again', async () => {
    await editor()
    await open()
    const value = vi.spyOn(HTMLInputElement.prototype, 'value', 'set')

    const field = await pick()

    expect(value.mock.contexts[value.mock.calls.findIndex(([v]) => v === '')]).toBe(field)
  })

  it('says it if only this tab has the photo', async () => {
    fake.storage.updateRecipeImage.mockResolvedValue(false)
    await editor()
    const live = document.querySelector('.editor-picture [aria-live]')!
    expect(textOf(live)).toBe('')
    await open()
    await pick()
    await click(button('Übernehmen'))

    expect(textOf(live)).toBe(
      'Bild nur in diesem Tab Das Gerät konnte es nicht speichern. Lass den Tab offen, bis das Rezept gespeichert und das Bild gesendet ist.',
    )
  })
})

describe('RecipeEditor, cropping the picture', () => {
  async function cropping(image: RecipeImage = SERVER_IMAGE) {
    const mounted = await editor({ image })
    await open('Bild ändern')
    await click(button('Ausschnitt anpassen'))
    return mounted
  }

  it('starts from the crop there is and changes nothing before "Übernehmen"', async () => {
    const { id } = await cropping()
    expect(said()).toEqual(['20 % von links', '40 % von oben', '2-fach'])

    await press('ArrowRight')
    await click(button('Zurück zu „Bild zum Rezept“'))
    expect(draftImage(id).image).toEqual(SERVER_IMAGE)
    await click(button('Ausschnitt anpassen'))
    expect(said()[0]).toBe('20 % von links')

    await press('ArrowRight')
    await click(button('Übernehmen'))
    expect(dialog()).toBeNull()
    expect(cropOf(draftImage(id).image)).toEqual({ focusX: 0.22, focusY: 0.4, zoom: 2 })
  })

  it('is no change if the crop stays as it was', async () => {
    const { id } = await cropping()

    await click(button('Übernehmen'))

    expect(fake.stores.recipes.draft(id)?.imageChange).toBeUndefined()
  })

  it('moves the point with all four arrow keys, and the focus says which way', async () => {
    await cropping()
    expect(document.activeElement).toBe(slider(LEFT_RIGHT))

    const event = await press('ArrowDown')
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(slider(UP_DOWN))
    expect(said().slice(0, 2)).toEqual(['20 % von links', '42 % von oben'])

    await press('ArrowUp')
    await press('ArrowUp')
    await press('ArrowLeft')
    expect(document.activeElement).toBe(slider(LEFT_RIGHT))
    expect(said().slice(0, 2)).toEqual(['18 % von links', '38 % von oben'])

    // The other keys of a slider stay with the browser.
    expect((await press('End')).defaultPrevented).toBe(false)
  })

  it('takes what a screen reader sets on the sliders', async () => {
    const { id } = await cropping()
    for (const [name, value] of [
      [LEFT_RIGHT, '70'],
      [UP_DOWN, '10'],
      ['Näher', '3.5'],
    ] as const) {
      const input = slider(name)
      input.value = value
      input.dispatchEvent(new Event('input'))
      await flushPromises()
    }
    expect(said()).toEqual(['70 % von links', '10 % von oben', '3,5-fach'])

    await click(button('Übernehmen'))
    expect(cropOf(draftImage(id).image)).toEqual({ focusX: 0.7, focusY: 0.1, zoom: 3.5 })
  })

  it('zooms with − and + up to its limits, and says the value', async () => {
    await cropping(makeRecipeImage({ id: 'i1', zoom: 3.9 }))
    const live = dialog()!.querySelector('.zoom [aria-live]')
    expect(textOf(live)).toBe('')

    await click(button('Näher heran'))
    expect(textOf(live)).toBe('4-fach')
    expect(button('Näher heran').getAttribute('aria-disabled')).toBe('true')
    expect(button('Weiter weg').getAttribute('aria-disabled')).toBeNull()

    await click(button('Zurücksetzen'))
    expect(said()).toEqual(['50 % von links', '50 % von oben', '1-fach'])
    expect(button('Weiter weg').getAttribute('aria-disabled')).toBe('true')
    expect(button('Zurücksetzen').getAttribute('aria-disabled')).toBe('true')
  })

  describe('with a pointer', () => {
    const area = () => dialog()!.querySelector<HTMLElement>('.stage > .photo')!

    // The photo is 400 by 300 at (10, 20).
    async function onPhoto() {
      const mounted = await cropping()
      area().getBoundingClientRect = () => new DOMRect(10, 20, 400, 300)
      return mounted
    }

    async function pointer(
      type: string,
      [x, y]: [number, number],
      { on = area() as Element, pointerType = 'mouse', pointerId = 1 } = {},
    ) {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
      Object.assign(event, { pointerType, pointerId })
      Object.defineProperty(event, 'isPrimary', { value: pointerId === 1 })
      on.dispatchEvent(event)
      await flushPromises()
    }

    it('goes where a finger taps, but scrolls with a finger that moves', async () => {
      await onPhoto()
      const touch = { pointerType: 'touch' }

      await pointer('pointerdown', [210, 170], touch)
      await pointer('pointermove', [310, 170], touch)
      expect(said()[0]).toBe('20 % von links')

      await pointer('click', [310, 95], touch)
      expect(said().slice(0, 2)).toEqual(['75 % von links', '25 % von oben'])
    })

    it('is dragged by a finger from where it was taken', async () => {
      await onPhoto()
      const onPoint = { on: dialog()!.querySelector('.point')!, pointerType: 'touch' }

      // At 20 % and 40 % the point is at (90, 140); taken 10px beside it.
      await pointer('pointerdown', [100, 140], onPoint)
      expect(said()[0]).toBe('20 % von links')
      await pointer('pointermove', [200, 170], onPoint)
      await pointer('pointerup', [200, 170], onPoint)
      await pointer('click', [200, 170], onPoint)
      expect(said().slice(0, 2)).toEqual(['45 % von links', '50 % von oben'])

      await pointer('pointermove', [300, 170], onPoint)
      expect(said()[0]).toBe('45 % von links')
    })

    it('stays with the finger that took it when a second one touches the photo', async () => {
      await onPhoto()
      const first = { on: dialog()!.querySelector('.point')!, pointerType: 'touch' }
      const second = { pointerType: 'touch', pointerId: 2 }

      await pointer('pointerdown', [90, 140], first)
      await pointer('pointerdown', [390, 300], second)
      await pointer('pointermove', [380, 290], second)
      expect(said().slice(0, 2)).toEqual(['20 % von links', '40 % von oben'])

      await pointer('pointerup', [380, 290], second)
      await pointer('pointermove', [210, 170], first)
      expect(said().slice(0, 2)).toEqual(['50 % von links', '50 % von oben'])

      // The click after the drag: still not a tap.
      await pointer('pointerup', [210, 170], first)
      await pointer('click', [230, 170], first)
      expect(said()[0]).toBe('50 % von links')
    })

    it('gives the arrow keys to the point after a click on the photo', async () => {
      await onPhoto()
      button('Zurücksetzen').focus()

      await pointer('pointerdown', [210, 170])
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      area().dispatchEvent(down)

      // The browser would take the focus away again.
      expect(down.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(slider(LEFT_RIGHT))
      await press('ArrowRight')
      expect(said()[0]).toBe('52 % von links')
    })

    it('follows a pressed mouse from anywhere on the photo, not beyond it', async () => {
      await onPhoto()

      await pointer('pointerdown', [210, 170])
      expect(said().slice(0, 2)).toEqual(['50 % von links', '50 % von oben'])
      await pointer('pointermove', [290, 200])
      expect(said().slice(0, 2)).toEqual(['70 % von links', '60 % von oben'])
      await pointer('pointermove', [600, 0])
      expect(said().slice(0, 2)).toEqual(['100 % von links', '0 % von oben'])
    })
  })

  it('shows the crop at both places the picture is seen, hidden from screen readers', async () => {
    await cropping()
    await press('ArrowRight')

    const previews = dialog()!.querySelector('.previews')!
    expect(previews.getAttribute('aria-hidden')).toBe('true')
    const head = previews.querySelector<HTMLElement>('.preview--head img')!
    expect(head.style.getPropertyValue('--focus-x')).toBe('0.22')
  })

  it('starts afresh with another photo', async () => {
    const { id } = await cropping()
    await press('ArrowRight')

    await pick()

    expect(heading()).toBe('Ausschnitt')
    expect(said()).toEqual(['50 % von links', '50 % von oben', '1-fach'])
    expect(draftImage(id).files).not.toBeNull()
  })

  it.each([
    ['removed', null],
    ['replaced', makeRecipeImage({ id: 'i2' })],
  ])('goes back when the picture is %s elsewhere, and stays there', async (_, image) => {
    const { saved } = await cropping()
    const elsewhere = async (now: RecipeImage | null, imageSeq: number) => {
      fake.services.recipes.get.mockResolvedValue({ ...saved!, image: now, imageSeq })
      await fake.stores.recipes.fetch('r1')
      await flushPromises()
    }

    await elsewhere(image, 9)

    expect(heading()).toBe('Bild zum Rezept')
    expect(button('Ausschnitt anpassen') === undefined).toBe(image === null)
    expect(document.activeElement).toBe(dialog()!.querySelector('.menu'))

    await elsewhere(makeRecipeImage({ id: 'i3' }), 10)
    expect(heading()).toBe('Bild zum Rezept')
  })

  it('says so if the picture cannot be loaded', async () => {
    await cropping()

    dialog()!.querySelector('.whole')!.dispatchEvent(new Event('error'))
    await flushPromises()

    expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(
      'Das Bild lässt sich gerade nicht laden.',
    )
    expect(button('Übernehmen')).toBeUndefined()
    // The point had the focus and is gone.
    expect(document.activeElement).toBe(button('Anderes Bild'))
  })

  it('tries a picture again that could not be loaded, once the connection is back', async () => {
    await cropping()
    await goOffline(true)
    dialog()!.querySelector('.whole')!.dispatchEvent(new Event('error'))
    await flushPromises()

    await goOffline(false)

    expect(dialog()!.querySelector('[role=alert]')).toBeNull()
    expect(dialog()!.querySelector('.whole')).not.toBeNull()
    expect(button('Übernehmen')).toBeDefined()
  })

  it('is off offline for a picture on the server, not for one on this device', async () => {
    await editor({ image: SERVER_IMAGE })
    await goOffline(true)
    await open('Bild ändern')

    const adjust = button('Ausschnitt anpassen')
    expect(adjust.getAttribute('aria-disabled')).toBe('true')
    expect(detailOf(adjust)).toBe('Offline. Das Bild liegt nicht auf diesem Gerät.')
    await click(adjust)
    expect(heading()).toBe('Bild zum Rezept')

    // Choosing works, and so does cropping what was chosen.
    await pick()
    await click(button('Zurück zu „Bild zum Rezept“'))
    expect(button('Ausschnitt anpassen').getAttribute('aria-disabled')).toBeNull()
  })
})

describe('RecipeEditor, removing the picture', () => {
  it.each([
    ['of the server', false],
    ['just chosen', true],
  ])('removes the one %s and brings it back with "Rückgängig"', async (_, chosen) => {
    const { id } = await editor({ image: SERVER_IMAGE })
    await open('Bild ändern')
    if (chosen) {
      await pick()
      await press('ArrowRight')
      await click(button('Übernehmen'))
      await open('Bild ändern')
    }
    const before = draftImage(id)

    await click(button('Bild entfernen'), 0)

    expect(dialog()).toBeNull()
    expect(draftImage(id).image).toBeNull()
    expect(editorImage()).toBeNull()
    const [toast] = toasts()
    expect(toast).toMatchObject({
      text: 'Bild entfernt',
      actionLabel: 'Rückgängig',
      focusAction: true,
    })

    useToastsStore(fake.pinia).runAction(toast!.id)
    await flushPromises()
    expect(draftImage(id)).toEqual(before)
    // As it was on the server: no change is left.
    expect(fake.stores.recipes.draft(id)?.imageChange !== undefined).toBe(chosen)
  })

  it.each([
    ['the keyboard', 0],
    ['a click', 1],
  ])('moves the focus to "Rückgängig" only after %s: detail %i', async (_, detail) => {
    const clock = stopReadingClock()
    await editor({ image: SERVER_IMAGE, withToasts: true })
    await open('Bild ändern')
    clock.pass()

    await click(button('Bild entfernen'), detail)

    const undo = button('Rückgängig')
    expect(undo.closest('.toasts')).not.toBeNull()
    expect(document.activeElement === undo).toBe(detail === 0)
  })

  it('has the focus on the button of the picture after "Rückgängig" with a key', async () => {
    await editor({ image: SERVER_IMAGE, withToasts: true })
    await open('Bild ändern')
    await click(button('Bild entfernen'), 0)

    await click(button('Rückgängig'), 0)

    expect(editorImage()).not.toBeNull()
    expect(document.activeElement).toBe(button('Bild ändern'))
  })

  it('has one way back at a time, and none once there is another photo', async () => {
    await editor({ image: SERVER_IMAGE })
    const removeIt = async () => {
      await open('Bild ändern')
      await click(button('Bild entfernen'))
    }
    await removeIt()
    expect(toasts()).toHaveLength(1)

    await open()
    await pick()
    expect(toasts()).toEqual([])
    await click(button('Übernehmen'))
    await removeIt()
    expect(toasts()).toHaveLength(1)
  })

  it('has one way back too if the next picture came from elsewhere', async () => {
    const { saved } = await editor({ image: null })
    await open()
    await pick()
    await click(button('Übernehmen'))
    await open('Bild ändern')
    await click(button('Bild entfernen'))
    const [first] = toasts()
    fake.services.recipes.get.mockResolvedValue({ ...saved!, image: SERVER_IMAGE, imageSeq: 9 })
    await fake.stores.recipes.fetch('r1')
    await flushPromises()

    await open('Bild ändern')
    await click(button('Bild entfernen'))

    expect(toasts()).toHaveLength(1)
    expect(toasts()[0]!.id).not.toBe(first!.id)
  })

  it('takes the way back away once the recipe is being saved', async () => {
    await editor({ image: SERVER_IMAGE })
    await open('Bild ändern')
    await click(button('Bild entfernen'))
    fake.services.recipes.get.mockReturnValue(new Promise(() => {}))
    fake.services.recipes.replace.mockReturnValue(new Promise(() => {}))
    expect(toasts()).toHaveLength(1)

    await click(button('Speichern'))

    expect(toasts()).toEqual([])
  })
})

describe('RecipeEditor, saving with a picture', () => {
  it('opens the recipe at once, whatever becomes of the picture', async () => {
    const { id, router } = await editor()
    await open()
    await pick()
    await click(button('Übernehmen'))
    fake.services.recipes.create.mockImplementation(async ({ id: created, recipe }) =>
      makeRecipe({ ...(recipe as object), id: created! }),
    )
    const upload = deferred<never>()
    fake.services.recipes.putImage.mockReturnValue(upload.promise)

    await click(button('Speichern'))

    expect(fake.services.recipes.putImage).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${id}`)
    expect(toasts().map((t) => t.text)).toEqual(['Linsencurry gespeichert'])

    upload.reject(new ApiError(ERROR_CODE_NETWORK))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${id}`)
    expect(fake.stores.recipes.imageStatus(id)?.mark).toBe('imageWaits')
  })

  it.each([
    ['a new photo', 'Deine Änderungen hier gehen verloren, auch das neue Foto.'],
    ['only another crop', 'Deine Änderungen hier gehen verloren.'],
    ['only the removal', 'Deine Änderungen hier gehen verloren.'],
    ['a photo that waits since before', 'Deine Änderungen hier gehen verloren.'],
  ])('says what reloading throws away: %s', async (what, detail) => {
    if (what.includes('waits')) {
      fake.storage.readRecipeImages.mockResolvedValue([
        {
          id: 'r1',
          attempts: [],
          waiting: {
            key: 'k1',
            changedAt: '2026-01-02T10:00:00Z',
            savedAt: '2026-01-02T10:00:00Z',
            base: { image: SERVER_IMAGE, imageSeq: 5 },
            kind: 'new',
            image: makeRecipeImage({ id: 'w1' }),
            large: PHOTO.large,
            preview: PHOTO.preview,
          },
        },
      ])
    }
    const { saved } = await editor({ image: SERVER_IMAGE })
    await open('Bild ändern')
    if (what === 'only the removal') await click(button('Bild entfernen'))
    else {
      if (what === 'a new photo') await pick()
      else await click(button('Ausschnitt anpassen'))
      await press('ArrowRight')
      await click(button('Übernehmen'))
    }
    // Without a changed word it would not ask.
    const duration = document.querySelector<HTMLInputElement>('.duration input')!
    duration.value = '30'
    duration.dispatchEvent(new Event('input'))
    const newer = { ...saved!, title: 'Vom Handy', serverSeq: saved!.serverSeq + 1 }
    fake.services.recipes.get.mockResolvedValue(newer)
    fake.services.recipes.replace.mockRejectedValue(new ApiError('RECIPE_OUTDATED', 409))

    await click(button('Speichern'))

    expect(heading()).toBe('Anderswo geändert')
    const reload = [...dialog()!.querySelectorAll('.choice')].at(-1)!
    expect(detailOf(reload)).toBe(detail)
  })
})
