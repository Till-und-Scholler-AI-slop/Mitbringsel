import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { useToastsStore } from '@/stores/toasts'
import { makeItem, makeSuggestion } from '@/test/fixtures'
import { stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import QuickAddBar from '../QuickAddBar.vue'

let ctx: FakeStoresContext
let itemsService: FakeStoresContext['services']['items']

function item(id: string, name: string): Item {
  return makeItem({ id, name, createdBy: 'user-1', updatedBy: 'user-1' })
}

function mountBar(
  locale: 'de' | 'en' = 'en',
  opensDialog?: boolean,
  pressed?: boolean,
  extra: { compact?: boolean; label?: string; listId?: string; groupId?: string } = {},
) {
  return mount(QuickAddBar, {
    props: { listId: 'l1', groupId: 'g1', opensDialog, pressed, ...extra },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
}

/** Types into the field and presses Enter. */
async function type(wrapper: ReturnType<typeof mountBar>, text: string) {
  await wrapper.get('input').setValue(text)
  await wrapper.get('form').trigger('submit')
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

beforeEach(() => {
  vi.clearAllMocks()
  setOnline(true)
  ctx = createFakeStores({ userId: 'user-1', autoOutbox: true })
  itemsService = ctx.services.items
  itemsService.create.mockImplementation((_listId, request) =>
    Promise.resolve(item(request.id!, request.name)),
  )
})

afterEach(() => {
  vi.useRealTimers()
  setOnline(true)
})

describe('QuickAddBar', () => {
  it('labels the field and limits it to what the API takes', () => {
    const wrapper = mountBar()
    const input = wrapper.get('input')

    expect(input.attributes('aria-label')).toBe('Add item')
    expect(input.attributes('placeholder')).toBe('What do we need?')
    expect(input.attributes('maxlength')).toBe('100')
  })

  it('adds the trimmed name through the outbox and empties the field at once', async () => {
    const wrapper = mountBar()

    await type(wrapper, '  Hafermilch ')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        id: expect.any(String),
        name: 'Hafermilch',
        clock: expect.any(String),
      }),
    )
    expect(wrapper.get('input').element.value).toBe('')
  })

  it('keeps the focus in the field for the next item', async () => {
    const wrapper = mountBar()
    wrapper.get('input').element.focus()

    await type(wrapper, 'Hafermilch')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('input').element)
  })

  it('sends nothing for a blank name', async () => {
    const wrapper = mountBar()

    await type(wrapper, '   ')

    expect(itemsService.create).not.toHaveBeenCalled()
  })

  it('hands what was typed to the form with details', async () => {
    const wrapper = mountBar()
    await wrapper.get('input').setValue(' Tomaten ')

    await wrapper.get('.details').trigger('click')

    expect(wrapper.emitted('details')).toEqual([['Tomaten']])
    expect(wrapper.get('input').element.value).toBe('')
    expect(itemsService.create).not.toHaveBeenCalled()
    expect(wrapper.get('.details').attributes('aria-label')).toBe('Add with details')
  })

  it('announces a dialog only when the form with details is one', () => {
    const dialog = mountBar()
    const panel = mountBar('en', false)

    expect(dialog.get('.details').attributes('aria-haspopup')).toBe('dialog')
    expect(panel.get('.details').attributes('aria-haspopup')).toBeUndefined()
  })

  it('is no toggle without pressed, and says it adds with details', () => {
    const wrapper = mountBar()

    expect(wrapper.get('.details').attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.get('.details').attributes('aria-label')).toBe('Add with details')
  })

  it('shows whether the card offers a new item, and says what it does', () => {
    const pressed = mountBar('en', false, true)
    const released = mountBar('en', false, false)

    expect(pressed.get('.details').attributes('aria-pressed')).toBe('true')
    expect(released.get('.details').attributes('aria-pressed')).toBe('false')
    expect(pressed.get('.details').attributes('aria-label')).toBe('Add item with quantity and note')
    expect(pressed.get('.details').attributes('title')).toBe('Add item with quantity and note')
  })

  describe('keyboard on the phone', () => {
    const root = document.documentElement
    let viewport: EventTarget & { height: number; scale: number }

    beforeEach(() => {
      viewport = Object.assign(new EventTarget(), { height: 800, scale: 1 })
      vi.stubGlobal('visualViewport', viewport)
      vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(800)
      vi.stubGlobal('scrollTo', vi.fn())
    })

    afterEach(() => {
      root.style.removeProperty('--keyboard-inset')
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    function openKeyboard() {
      viewport.height = 460
      viewport.dispatchEvent(new Event('resize'))
    }

    it('lifts the bar above the keyboard while the field has focus', async () => {
      const wrapper = mountBar()
      await flushPromises()

      await wrapper.get('input').trigger('focus')
      openKeyboard()
      expect(root.style.getPropertyValue('--keyboard-inset')).toBe('340px')

      await wrapper.get('input').trigger('blur')
      expect(root.style.getPropertyValue('--keyboard-inset')).toBe('')
      wrapper.unmount()
    })

    it('leaves the compact bar of the context column alone', async () => {
      const wrapper = mountBar('en', undefined, undefined, { compact: true })
      await flushPromises()

      await wrapper.get('input').trigger('focus')
      openKeyboard()
      expect(root.style.getPropertyValue('--keyboard-inset')).toBe('')
      wrapper.unmount()
    })
  })

  describe('compact', () => {
    it('has no details button and no hint, and the usual label by default', () => {
      const wrapper = mountBar('en', undefined, undefined, { compact: true })

      expect(wrapper.find('.details').exists()).toBe(false)
      expect(wrapper.find('.hint').exists()).toBe(false)
      expect(wrapper.get('input').attributes('aria-label')).toBe('Add item')
    })

    it('takes its own label', () => {
      const wrapper = mountBar('de', undefined, undefined, {
        compact: true,
        label: 'Artikel zu Bäcker hinzufügen',
      })

      expect(wrapper.get('input').attributes('aria-label')).toBe('Artikel zu Bäcker hinzufügen')
    })

    it('adds to the list it was given', async () => {
      const wrapper = mountBar('en', undefined, undefined, { compact: true, listId: 'l2' })

      await type(wrapper, 'Brötchen')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l2',
        expect.objectContaining({ name: 'Brötchen' }),
      )
      expect(wrapper.get('input').element.value).toBe('')
    })

    it('leaves the normal bar as it was', () => {
      const wrapper = mountBar()

      expect(wrapper.find('.details').exists()).toBe(true)
      expect(wrapper.find('.hint').exists()).toBe(true)
    })
  })

  describe('quantity and unit parsing', () => {
    it('adds a parsed quantity without unit and clears the preview', async () => {
      vi.useFakeTimers()
      const wrapper = mountBar('de')

      await wrapper.get('input').setValue('7 Äpfel')

      const preview = wrapper.get('.preview')
      expect(preview.get('.preview-qty').text()).toBe('7')
      expect(preview.get('.preview-name').text()).toBe('Äpfel')
      expect(preview.attributes('aria-label')).toBe('Als Namen behalten: „7 Äpfel“')
      // Debounced so typing does not announce on every keystroke.
      expect(wrapper.get('[aria-live="polite"]').text()).toBe('')
      vi.advanceTimersByTime(500)
      await flushPromises()
      expect(wrapper.get('[aria-live="polite"]').text()).toBe('Erkannt: 7 Äpfel')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l1',
        expect.objectContaining({
          name: 'Äpfel',
          quantity: 7,
          unit: null,
        }),
      )
      expect(wrapper.find('.preview').exists()).toBe(false)
      vi.useRealTimers()
    })

    it('debounces live announcements while typing and announces only after pausing', async () => {
      vi.useFakeTimers()
      const wrapper = mountBar('de')
      const live = () => wrapper.get('[aria-live="polite"]')

      expect(live().attributes('aria-atomic')).toBe('true')

      await wrapper.get('input').setValue('500 g M')
      vi.advanceTimersByTime(200)
      expect(live().text()).toBe('')

      await wrapper.get('input').setValue('500 g Mehl')
      vi.advanceTimersByTime(200)
      expect(live().text()).toBe('')

      vi.advanceTimersByTime(300)
      await flushPromises()
      expect(live().text()).toBe('Erkannt: 500 g Mehl')

      vi.useRealTimers()
    })

    it('follows the locale decimal separator when parsing and formatting', async () => {
      const deWrapper = mountBar('de')
      await deWrapper.get('input').setValue('1,5 l Milch')
      expect(deWrapper.get('.preview-qty').text()).toBe('1,5 l')
      expect(deWrapper.get('.preview-name').text()).toBe('Milch')

      await deWrapper.get('input').setValue('1.5 l Milch')
      expect(deWrapper.find('.preview').exists()).toBe(false)
      deWrapper.unmount()

      const enWrapper = mountBar('en')
      await enWrapper.get('input').setValue('1.5 l Milk')
      expect(enWrapper.get('.preview-qty').text()).toBe('1.5 l')
      expect(enWrapper.get('.preview-name').text()).toBe('Milk')

      await enWrapper.get('input').setValue('1,5 l Milk')
      expect(enWrapper.find('.preview').exists()).toBe(false)
    })

    it('keeps the input as a plain name when tapping the preview and refocuses the field', async () => {
      const wrapper = mountBar('en')

      await wrapper.get('input').setValue('7 Up')
      const preview = wrapper.get('.preview')
      expect(preview.attributes('aria-label')).toBe('Keep as name: “7 Up”')

      await preview.trigger('click')

      expect(wrapper.find('.preview').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('input').element)
      expect(wrapper.get('[aria-live="polite"]').text()).toBe('Kept as name “7 Up”')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l1',
        expect.objectContaining({ name: '7 Up' }),
      )
      expect(itemsService.create.mock.calls[0]![1]).not.toHaveProperty('quantity')
    })

    it('re-enables parsing when text changes or the list switches after keeping as name', async () => {
      const wrapper = mountBar('de')

      await wrapper.get('input').setValue('7 Up')
      await wrapper.get('.preview').trigger('click')
      expect(wrapper.find('.preview').exists()).toBe(false)

      // Editing to something else and back to "7 Up" does not stay suppressed.
      await wrapper.get('input').setValue('')
      await wrapper.get('input').setValue('7 Up')
      expect(wrapper.find('.preview').exists()).toBe(true)

      await wrapper.get('.preview').trigger('click')
      expect(wrapper.find('.preview').exists()).toBe(false)

      // Switching to another list also resets the override.
      await wrapper.setProps({ listId: 'l2' })
      expect(wrapper.find('.preview').exists()).toBe(true)
    })

    it('hands recognized quantity and unit to the details form, unless kept as name', async () => {
      const wrapper = mountBar('de')

      await wrapper.get('input').setValue('500 g Mehl')
      await wrapper.get('.details').trigger('click')
      expect(wrapper.emitted('details')).toEqual([['Mehl', 500, 'g']])
      expect(wrapper.find('.preview').exists()).toBe(false)

      await wrapper.get('input').setValue('7 Äpfel')
      await wrapper.get('.details').trigger('click')
      expect(wrapper.emitted('details')?.[1]).toEqual(['Äpfel', 7, undefined])

      await wrapper.get('input').setValue('7 Up')
      await wrapper.get('.preview').trigger('click')
      await wrapper.get('.details').trigger('click')
      expect(wrapper.emitted('details')?.[2]).toEqual(['7 Up'])
    })

    it('also shows the preview in compact mode', async () => {
      const wrapper = mountBar('de', undefined, undefined, { compact: true, listId: 'l2' })

      await wrapper.get('input').setValue('2 Packungen Hafermilch')
      expect(wrapper.get('.preview-qty').text()).toBe('2 Packungen')
      expect(wrapper.get('.preview-name').text()).toBe('Hafermilch')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l2',
        expect.objectContaining({
          name: 'Hafermilch',
          quantity: 2,
          unit: 'pack',
        }),
      )
    })
  })

  describe('autocomplete suggestions', () => {
    async function seedSuggestions(
      list = [
        makeSuggestion({ id: 's1', name: 'Mehl', quantity: 500, unit: 'g', useCount: 5 }),
        makeSuggestion({ id: 's2', name: 'Milch', quantity: 1, unit: 'l', useCount: 3 }),
        makeSuggestion({ id: 's3', name: 'Hafermilch', quantity: 2, unit: 'l', useCount: 4 }),
      ],
    ) {
      ctx.services.suggestions.list.mockResolvedValue(list)
      await ctx.stores.suggestions.load('g1')
    }

    it('opens from 1 character on focus with WAI-ARIA combobox attributes and adds typed text on Enter without selection', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      expect(input.attributes('role')).toBe('combobox')
      expect(input.attributes('aria-autocomplete')).toBe('list')
      expect(input.attributes('aria-expanded')).toBe('false')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)

      await input.trigger('focus')
      await input.setValue('m')

      expect(input.attributes('aria-expanded')).toBe('true')
      const listbox = wrapper.get('[role="listbox"]')
      expect(input.attributes('aria-controls')).toBe(listbox.attributes('id'))
      expect(input.attributes('aria-activedescendant')).toBeUndefined()
      expect(wrapper.findAll('[role="option"]')).toHaveLength(3)

      // Enter with no active option must not be prevented so the form submits the exact typed text.
      const enterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(enterEvent)
      expect(enterEvent.defaultPrevented).toBe(false)
      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith('l1', expect.objectContaining({ name: 'm' }))
      expect(itemsService.create.mock.calls[0]![1]).not.toHaveProperty('quantity')
    })

    it('floats in the top layer from 48rem on and prevents the mousedown that would blur the field', async () => {
      stubMatchMedia(true)
      const showPopover = vi.fn()
      Object.assign(HTMLElement.prototype, { showPopover, hidePopover: vi.fn() })
      try {
        await seedSuggestions()
        const wrapper = mountBar('de')
        const input = wrapper.get('input')
        input.element.focus()
        await input.trigger('focus')
        await input.setValue('m')
        await flushPromises()

        const popover = wrapper.get('.suggestions')
        expect(popover.attributes('popover')).toBe('manual')
        expect(popover.classes()).toContain('suggestions--anchored')
        expect(showPopover).toHaveBeenCalledTimes(1)

        const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        wrapper.findAll('[role="option"]')[1]!.element.dispatchEvent(mousedown)
        expect(mousedown.defaultPrevented).toBe(true)
        await wrapper.findAll('[role="option"]')[1]!.trigger('click')
        await flushPromises()

        expect(itemsService.create).toHaveBeenCalledWith(
          'l1',
          expect.objectContaining({ name: 'Milch' }),
        )
        // jsdom does not move the focus on mousedown, so the prevented
        // default above is what keeps the focus in the field in a browser.
        wrapper.unmount()
      } finally {
        vi.unstubAllGlobals()
        delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
        delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
      }
    })

    it('stays in flow above the bar on the phone', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('m')

      const popover = wrapper.get('.suggestions')
      expect(popover.attributes('popover')).toBeUndefined()
      expect(popover.classes()).not.toContain('suggestions--anchored')
      wrapper.unmount()
    })

    it('navigates with ArrowDown/ArrowUp and adds the active suggestion with its remembered quantity on Enter', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('m')

      await input.trigger('keydown', { key: 'ArrowDown' })
      const firstId = wrapper.findAll('[role="option"]')[0]!.attributes('id')
      expect(input.attributes('aria-activedescendant')).toBe(firstId)

      await input.trigger('keydown', { key: 'ArrowDown' })
      const secondId = wrapper.findAll('[role="option"]')[1]!.attributes('id')
      expect(input.attributes('aria-activedescendant')).toBe(secondId)

      await input.trigger('keydown', { key: 'ArrowUp' })
      expect(input.attributes('aria-activedescendant')).toBe(firstId)

      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l1',
        expect.objectContaining({ name: 'Mehl', quantity: 500, unit: 'g' }),
      )
      expect(input.element.value).toBe('')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    })

    it('closes the popover on Escape without clearing input and stops propagation', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('me')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

      const escEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      const stopSpy = vi.spyOn(escEvent, 'stopPropagation')
      input.element.dispatchEvent(escEvent)
      await flushPromises()

      expect(stopSpy).toHaveBeenCalledOnce()
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
      expect(input.element.value).toBe('me')

      // Typing again reopens suggestions.
      await input.setValue('meh')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)
    })

    it('interplays with quick-add parsing ("2 kg me"): hides remembered quantity and lets user-typed quantity win', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('2 kg me')

      expect(wrapper.get('.preview-qty').text()).toBe('2 kg')
      const options = wrapper.findAll('[role="option"]')
      expect(options).toHaveLength(1)
      expect(options[0]!.get('.name').text()).toBe('Mehl')
      // Remembered "500 g" must not be shown when user typed "2 kg".
      expect(options[0]!.find('.qty').exists()).toBe(false)

      await options[0]!.trigger('click')
      await flushPromises()

      expect(itemsService.create).toHaveBeenCalledWith(
        'l1',
        expect.objectContaining({ name: 'Mehl', quantity: 2, unit: 'kg' }),
      )
    })

    it('marks items already open on the current list and sorts them last', async () => {
      await seedSuggestions()
      ctx.services.items.list.mockResolvedValue([item('i1', 'Mehl')])
      await ctx.stores.items.load('l1')

      const wrapper = mountBar('de')
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('m')

      const options = wrapper.findAll('[role="option"]')
      expect(options[options.length - 1]!.get('.name').text()).toBe('Mehl')
      expect(options[options.length - 1]!.get('.on-list').text()).toBe('Auf der Liste')
    })

    it('hides forget for local-only entries and offline, removes server entries and toasts on error', async () => {
      await seedSuggestions([
        makeSuggestion({ id: 's-server', name: 'Mehl', quantity: 500, unit: 'g' }),
      ])
      ctx.stores.suggestions.recordLocal('g1', { name: 'Meersalz' })
      ctx.services.suggestions.remove.mockResolvedValue(undefined)

      const wrapper = mountBar('de')
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('me')

      // Only the server-known suggestion has a forget button; local-only "Meersalz" does not.
      expect(wrapper.findAll('button.forget')).toHaveLength(1)
      expect(wrapper.get('button.forget').attributes('aria-label')).toBe(
        'Vorschlag „Mehl“ entfernen',
      )

      // Offline hides the forget button completely.
      setOnline(false)
      await flushPromises()
      expect(wrapper.findAll('button.forget')).toHaveLength(0)

      // Back online: failing remove shows an error toast.
      setOnline(true)
      await flushPromises()
      ctx.services.suggestions.remove.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
      await wrapper.get('button.forget').trigger('click')
      await flushPromises()

      const toasts = useToastsStore()
      expect(toasts.toasts).toHaveLength(1)
      expect(toasts.toasts[0]!.kind).toBe('error')
      expect(toasts.toasts[0]!.text).toBe('Der Vorschlag konnte nicht entfernt werden.')

      // Succeeding remove deletes the suggestion.
      ctx.services.suggestions.remove.mockResolvedValueOnce(undefined)
      await wrapper.get('button.forget').trigger('click')
      await flushPromises()

      expect(ctx.services.suggestions.remove).toHaveBeenCalledWith('g1', 's-server')
      expect(wrapper.findAll('[role="option"]')).toHaveLength(1)
      expect(wrapper.get('[role="option"] .name').text()).toBe('Meersalz')
    })

    it('announces suggestion count after a short delay', async () => {
      vi.useFakeTimers()
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')
      const live = () => wrapper.get('.suggestions-live')

      await input.trigger('focus')
      await input.setValue('m')
      expect(live().text()).toBe('')

      vi.advanceTimersByTime(450)
      await flushPromises()
      expect(live().text()).toBe('3 Vorschläge')
    })

    it('ignores Arrow and Enter keys during IME composition', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('m')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

      // 1) Native isComposing flag on the KeyboardEvent.
      const composingDown = new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(composingDown)
      expect(composingDown.defaultPrevented).toBe(false)
      expect(input.attributes('aria-activedescendant')).toBeUndefined()

      // 2) compositionstart / compositionend lifecycle (e.g. older Safari).
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(input.attributes('aria-activedescendant')).toBeDefined()

      await input.trigger('compositionstart')
      const composingEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(composingEnter)
      await flushPromises()
      expect(composingEnter.defaultPrevented).toBe(false)
      expect(itemsService.create).not.toHaveBeenCalled()

      await input.trigger('compositionend')
      const normalEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(normalEnter)
      await flushPromises()
      expect(normalEnter.defaultPrevented).toBe(true)
      expect(itemsService.create).toHaveBeenCalledOnce()
    })

    it('forgets the active suggestion via Shift+Delete when online and server-known', async () => {
      await seedSuggestions([
        makeSuggestion({
          id: 's-server',
          name: 'Mehl',
          quantity: 500,
          unit: 'g',
          useCount: 5,
          lastUsedAt: new Date().toISOString(),
        }),
      ])
      ctx.stores.suggestions.recordLocal('g1', { name: 'Meersalz' })
      ctx.services.suggestions.remove.mockResolvedValue(undefined)

      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('me')

      // Shift+Delete with no active option does nothing.
      const idleDel = new KeyboardEvent('keydown', {
        key: 'Delete',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(idleDel)
      expect(idleDel.defaultPrevented).toBe(false)
      expect(ctx.services.suggestions.remove).not.toHaveBeenCalled()

      // Highlight the server-known suggestion ("Mehl", first) and press Shift+Delete while offline.
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.findAll('[role="option"]')[0]!.get('.name').text()).toBe('Mehl')
      setOnline(false)
      await flushPromises()
      const offlineDel = new KeyboardEvent('keydown', {
        key: 'Delete',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(offlineDel)
      expect(offlineDel.defaultPrevented).toBe(false)
      expect(ctx.services.suggestions.remove).not.toHaveBeenCalled()

      // Back online: Shift+Delete on the local-only suggestion ("Meersalz", second) does nothing.
      setOnline(true)
      await flushPromises()
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.findAll('[role="option"]')[1]!.get('.name').text()).toBe('Meersalz')
      const localDel = new KeyboardEvent('keydown', {
        key: 'Delete',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(localDel)
      expect(localDel.defaultPrevented).toBe(false)
      expect(ctx.services.suggestions.remove).not.toHaveBeenCalled()

      // Back on "Mehl": Shift+Delete removes the active server suggestion.
      await input.trigger('keydown', { key: 'ArrowUp' })
      const onlineDel = new KeyboardEvent('keydown', {
        key: 'Delete',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      input.element.dispatchEvent(onlineDel)
      await flushPromises()

      expect(onlineDel.defaultPrevented).toBe(true)
      expect(ctx.services.suggestions.remove).toHaveBeenCalledWith('g1', 's-server')
      expect(wrapper.findAll('[role="option"]')).toHaveLength(1)
      expect(wrapper.get('[role="option"] .name').text()).toBe('Meersalz')
    })

    it('keeps the active option tied to suggestion id when results reorder', async () => {
      await seedSuggestions()
      const wrapper = mountBar('de')
      const input = wrapper.get('input')

      await input.trigger('focus')
      await input.setValue('m')

      // Order is Mehl (0), Milch (1), Hafermilch (2). Highlight Milch (index 1).
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.findAll('[role="option"]')[1]!.get('.name').text()).toBe('Milch')
      expect(wrapper.findAll('[role="option"]')[1]!.attributes('aria-selected')).toBe('true')

      // Now "Mehl" appears on the open list and moves to the bottom; Milch becomes index 0.
      ctx.services.items.list.mockResolvedValue([item('i1', 'Mehl')])
      await ctx.stores.items.load('l1')
      await flushPromises()

      const reordered = wrapper.findAll('[role="option"]')
      expect(reordered[0]!.get('.name').text()).toBe('Milch')
      expect(reordered[0]!.attributes('aria-selected')).toBe('true')
      expect(reordered[1]!.attributes('aria-selected')).toBe('false')
      expect(input.attributes('aria-activedescendant')).toBe(reordered[0]!.attributes('id'))

      // Pressing Enter still picks Milch, not whatever moved into index 1.
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(itemsService.create).toHaveBeenCalledWith(
        'l1',
        expect.objectContaining({ name: 'Milch', quantity: 1, unit: 'l' }),
      )
    })
  })
})
