import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import { addStep, setStepText } from '@/services/recipeEditor'
import { makeRecipe, makeRecipeImage } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe } from '@/types/api'

import { DRAFT_SAVE_DELAY_MS, provideRecipeDraft, type RecipeDraftControl } from '../useRecipeDraft'

let fake: FakeStoresContext

beforeEach(() => {
  vi.useFakeTimers()
  fake = createFakeStores()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mountDraft() {
  const draft = fake.stores.recipes.startNew()
  const update = vi.spyOn(fake.stores.recipes, 'updateDraft')
  let control!: RecipeDraftControl
  const wrapper = mount(
    defineComponent({
      setup() {
        control = provideRecipeDraft(draft)
        return () => h('p')
      },
    }),
    { global: { plugins: [fake.pinia] } },
  )
  return { draft, update, control, wrapper }
}

describe('useRecipeDraft', () => {
  it('starts a new draft with one empty step at the first step', () => {
    const { control } = mountDraft()

    expect(control.content.value.steps).toEqual([''])
    expect(control.editor.value).toEqual({ v: 1, screen: 'steps', active: 0, line: '' })
    expect(control.hasInput.value).toBe(false)
  })

  it('stores a change 400 ms after the last one, once', () => {
    const { draft, update, control } = mountDraft()

    control.change(setStepText(control.content.value, 0, 'Zw'))
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS - 1)
    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS - 1)
    expect(update).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![0]).toBe(draft.id)
    expect(update.mock.calls[0]![1].steps).toEqual(['Zwiebeln'])
    expect(fake.stores.recipes.draft(draft.id)?.content.steps).toEqual(['Zwiebeln'])
    expect(control.hasInput.value).toBe(true)
  })

  it('takes an image for input, and typing afterwards keeps it', () => {
    const { draft, control } = mountDraft()

    fake.stores.recipes.chooseImage(draft.id, {
      width: 4,
      height: 3,
      large: new ArrayBuffer(1),
      preview: new ArrayBuffer(1),
    })
    expect(control.hasInput.value).toBe(true)
    expect(control.unchanged.value).toBe(false)

    control.change({ ...control.content.value, title: 'Dal' })
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    expect(fake.stores.recipes.draft(draft.id)?.imageChange).toBeDefined()
  })

  it('stores the editor state with the content', () => {
    const { update, control } = mountDraft()

    control.change(addStep(control.content.value))
    control.setEditor({ active: 1, line: '1 Zwie' })
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![2]).toEqual({ v: 1, screen: 'steps', active: 1, line: '1 Zwie' })
  })

  it('stores at once when the screen changes', () => {
    const { update, control } = mountDraft()

    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))
    control.setEditor({ screen: 'end' })

    expect(update).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('stores at once on flush, and nothing when nothing changed', () => {
    const { update, control } = mountDraft()

    control.flush()
    expect(update).not.toHaveBeenCalled()

    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))
    control.flush()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    [
      'visibilitychange to hidden',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      },
    ],
  ])('stores at once on %s', (_name, fire) => {
    const { update, control } = mountDraft()

    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))
    fire()

    expect(update).toHaveBeenCalledTimes(1)
  })

  it('holds the draft for sync while the editor is there', () => {
    const release = vi.fn()
    const hold = vi.spyOn(fake.stores.recipes, 'holdDraft').mockReturnValue(release)
    const { draft, wrapper } = mountDraft()

    expect(hold).toHaveBeenCalledExactlyOnceWith(draft.id)
    expect(release).not.toHaveBeenCalled()

    wrapper.unmount()

    expect(release).toHaveBeenCalledOnce()
  })

  it('stores what is left when the editor goes away, and listens no more', () => {
    const { update, control, wrapper } = mountDraft()

    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))
    wrapper.unmount()
    expect(update).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new Event('pagehide'))
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('stores nothing once closed, neither what waits nor when it goes away', () => {
    const { update, control, wrapper } = mountDraft()
    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))

    control.close()
    control.change(setStepText(control.content.value, 0, 'Knoblauch'))
    control.setEditor({ screen: 'end' })
    control.flush()
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    window.dispatchEvent(new Event('pagehide'))
    wrapper.unmount()

    expect(update).not.toHaveBeenCalled()
    expect(control.content.value.steps).toEqual(['Zwiebeln'])
  })

  it('is no longer unchanged once closed: there is nothing left to throw away', () => {
    const { control } = mountDraft()
    expect(control.unchanged.value).toBe(true)

    control.close()

    expect(control.unchanged.value).toBe(false)
  })

  it('counts a title, a step text, an ingredient or a typed line as input, servings not', () => {
    const { control } = mountDraft()

    control.change({ ...control.content.value, servings: 6 })
    expect(control.hasInput.value).toBe(false)
    control.setEditor({ line: '1 Zwiebel' })
    expect(control.hasInput.value).toBe(true)
    control.setEditor({ line: ' ' })
    control.change({ ...control.content.value, title: 'Curry' })
    expect(control.hasInput.value).toBe(true)
  })
})

describe('useRecipeDraft, a change to a saved recipe (#401)', () => {
  const v1 = makeRecipe({ id: 'r1', title: 'Linsencurry', steps: ['Kochen.'], serverSeq: 1 })
  const v2 = { ...v1, title: 'Linsencurry mit Reis', serverSeq: 2 }

  // The store holds `recipe` as the server sent it.
  async function holds(recipe: Recipe) {
    fake.services.recipes.get.mockResolvedValueOnce(recipe)
    await fake.stores.recipes.fetch(recipe.id)
  }

  async function mountEdit() {
    const draft = (await fake.stores.recipes.startEdit('r1'))!
    let control!: RecipeDraftControl
    mount(
      defineComponent({
        setup() {
          control = provideRecipeDraft(draft)
          return () => h('p')
        },
      }),
      { global: { plugins: [fake.pinia] } },
    )
    return control
  }

  it('stays unchanged against its base once the store holds a newer version', async () => {
    await holds(v1)
    const control = await mountEdit()
    expect(control.base).toEqual(v1)

    await holds(v2)

    expect(fake.stores.recipes.get('r1')).toEqual(v2)
    expect(control.unchanged.value).toBe(true)
    expect(control.storedChanges(fake.stores.recipes.draft('r1')!)).toBe(false)
    control.change({ ...control.content.value, title: 'Dal' })
    expect(control.unchanged.value).toBe(false)
  })

  it('has the language of the recipe, a new one that of the user', async () => {
    fake.stores.preferences.setLocale('de')
    await holds({ ...v1, locale: 'en' })

    expect((await mountEdit()).locale.value).toBe('en')
    const { control } = mountDraft()
    expect(control.locale.value).toBe('de')
    fake.stores.preferences.setLocale('en')
    expect(control.locale.value).toBe('en')
  })

  it('is a change if only the image is another one', async () => {
    await holds({ ...v1, image: makeRecipeImage(), imageSeq: 1 })
    const control = await mountEdit()
    expect(control.unchanged.value).toBe(true)

    fake.stores.recipes.removeImage('r1')

    expect(control.unchanged.value).toBe(false)
  })

  it('is unchanged as well when it says what the version saved now says', async () => {
    await holds(v1)
    const control = await mountEdit()

    control.change({ ...control.content.value, title: v2.title })
    expect(control.unchanged.value).toBe(false)
    // Saved by this editor, or elsewhere with the same words.
    await holds(v2)

    expect(control.unchanged.value).toBe(true)
  })

  it('has no base when its version is no longer here, and is compared with the one that is', async () => {
    const older: RecipeDraft = {
      id: 'r1',
      baseSeq: 1,
      content: contentOf(v1),
      editor: null,
      createdAt: '2026-01-02T10:00:00Z',
      updatedAt: '2026-01-02T10:00:00Z',
    }
    fake.storage.readRecipeDrafts.mockResolvedValue([older])
    await holds(v2)
    const control = await mountEdit()

    expect(control.base).toBeNull()
    expect(control.unchanged.value).toBe(false)
    expect(control.storedChanges(older)).toBe(true)
  })

  it('has no base for a new recipe', () => {
    const { control } = mountDraft()

    expect(control.base).toBeNull()
  })
})
