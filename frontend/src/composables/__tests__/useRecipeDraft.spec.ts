import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

import { addStep, setStepText } from '@/services/recipeEditor'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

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

  it('stores what is waiting on close and nothing after it, not even when it goes away', () => {
    const { update, control, wrapper } = mountDraft()
    control.change(setStepText(control.content.value, 0, 'Zwiebeln'))

    control.close()
    expect(update).toHaveBeenCalledTimes(1)
    control.change(setStepText(control.content.value, 0, 'Knoblauch'))
    control.setEditor({ screen: 'end' })
    control.flush()
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    window.dispatchEvent(new Event('pagehide'))
    wrapper.unmount()

    expect(update).toHaveBeenCalledTimes(1)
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
