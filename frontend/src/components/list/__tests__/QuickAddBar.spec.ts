import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { createAppI18n } from '@/i18n'
import type { ItemsService } from '@/services/api/items'
import type { Item } from '@/types/api'

import QuickAddBar from '../QuickAddBar.vue'

const itemsService = vi.hoisted(() => ({
  list: vi.fn<ItemsService['list']>(),
  listGroup: vi.fn<ItemsService['listGroup']>(),
  create: vi.fn<ItemsService['create']>(),
  update: vi.fn<ItemsService['update']>(),
  remove: vi.fn<ItemsService['remove']>(),
  removeChecked: vi.fn<ItemsService['removeChecked']>(),
}))

// vi.hoisted runs before the imports, so the fakes have to be imported by hand.
const serverEvents = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeServerEvents')).createFakeServerEvents(),
)
const outbox = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeOutbox')).createFakeOutbox(),
)

vi.mock('@/stores/items', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/items')>()
  return {
    ...original,
    useItemsStore: original.defineItemsStore(
      itemsService,
      () => 'user-1',
      serverEvents,
      undefined,
      {
        openOutbox: outbox.open,
      },
    ),
  }
})

function item(id: string, name: string): Item {
  return {
    id,
    listId: 'l1',
    name,
    quantity: null,
    unit: null,
    note: null,
    checked: false,
    checkedBy: null,
    checkedAt: null,
    createdBy: 'user-1',
    createdAt: '2026-01-01T10:00:00Z',
    updatedBy: 'user-1',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
    clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
  }
}

function mountBar(
  locale: 'de' | 'en' = 'en',
  opensDialog?: boolean,
  pressed?: boolean,
  extra: { compact?: boolean; label?: string; listId?: string } = {},
) {
  return mount(QuickAddBar, {
    props: { listId: 'l1', opensDialog, pressed, ...extra },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
}

/** Types into the field and presses Enter. */
async function type(wrapper: ReturnType<typeof mountBar>, text: string) {
  await wrapper.get('input').setValue(text)
  await wrapper.get('form').trigger('submit')
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  serverEvents.clear()
  outbox.clear()
  outbox.auto(itemsService)
  itemsService.create.mockImplementation((_listId, request) =>
    Promise.resolve(item(request.id!, request.name)),
  )
})

describe('QuickAddBar', () => {
  it('labels the field and limits it to what the API takes', () => {
    const wrapper = mountBar()
    const input = wrapper.get('input')

    expect(input.attributes('aria-label')).toBe('Add item')
    expect(input.attributes('placeholder')).toBe('What do we need?')
    expect(input.attributes('maxlength')).toBe('100')
    wrapper.unmount()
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
    wrapper.unmount()
  })

  it('keeps the focus in the field for the next item', async () => {
    const wrapper = mountBar()
    wrapper.get('input').element.focus()

    await type(wrapper, 'Hafermilch')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('input').element)
    wrapper.unmount()
  })

  it('sends nothing for a blank name', async () => {
    const wrapper = mountBar()

    await type(wrapper, '   ')

    expect(itemsService.create).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('hands what was typed to the form with details', async () => {
    const wrapper = mountBar()
    await wrapper.get('input').setValue(' Tomaten ')

    await wrapper.get('.details').trigger('click')

    expect(wrapper.emitted('details')).toEqual([['Tomaten']])
    expect(wrapper.get('input').element.value).toBe('')
    expect(itemsService.create).not.toHaveBeenCalled()
    expect(wrapper.get('.details').attributes('aria-label')).toBe('Add with details')
    wrapper.unmount()
  })

  it('announces a dialog only when the form with details is one', () => {
    const dialog = mountBar()
    const panel = mountBar('en', false)

    expect(dialog.get('.details').attributes('aria-haspopup')).toBe('dialog')
    expect(panel.get('.details').attributes('aria-haspopup')).toBeUndefined()
    dialog.unmount()
    panel.unmount()
  })

  it('is no toggle without pressed, and says it adds with details', () => {
    const wrapper = mountBar()

    expect(wrapper.get('.details').attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.get('.details').attributes('aria-label')).toBe('Add with details')
    wrapper.unmount()
  })

  it('shows whether the card offers a new item, and says what it does', () => {
    const pressed = mountBar('en', false, true)
    const released = mountBar('en', false, false)

    expect(pressed.get('.details').attributes('aria-pressed')).toBe('true')
    expect(released.get('.details').attributes('aria-pressed')).toBe('false')
    expect(pressed.get('.details').attributes('aria-label')).toBe('Add item with quantity and note')
    expect(pressed.get('.details').attributes('title')).toBe('Add item with quantity and note')
    pressed.unmount()
    released.unmount()
  })

  describe('compact', () => {
    it('has no details button and no hint, and the usual label by default', () => {
      const wrapper = mountBar('en', undefined, undefined, { compact: true })

      expect(wrapper.find('.details').exists()).toBe(false)
      expect(wrapper.find('.hint').exists()).toBe(false)
      expect(wrapper.get('input').attributes('aria-label')).toBe('Add item')
      wrapper.unmount()
    })

    it('takes its own label', () => {
      const wrapper = mountBar('de', undefined, undefined, {
        compact: true,
        label: 'Artikel zu Bäcker hinzufügen',
      })

      expect(wrapper.get('input').attributes('aria-label')).toBe('Artikel zu Bäcker hinzufügen')
      wrapper.unmount()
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
      wrapper.unmount()
    })

    it('leaves the normal bar as it was', () => {
      const wrapper = mountBar()

      expect(wrapper.find('.details').exists()).toBe(true)
      expect(wrapper.find('.hint').exists()).toBe(true)
      wrapper.unmount()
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
      wrapper.unmount()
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
      wrapper.unmount()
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
      enWrapper.unmount()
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
      wrapper.unmount()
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
      wrapper.unmount()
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
      wrapper.unmount()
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
      wrapper.unmount()
    })
  })
})
