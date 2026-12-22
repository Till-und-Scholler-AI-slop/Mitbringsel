import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeItem, makeSuggestion } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import ItemForm from '../ItemForm.vue'

let ctx: FakeStoresContext
let itemsService: FakeStoresContext['services']['items']

function item(id: string, name: string): Item {
  return makeItem({ id, name, createdBy: 'user-1', updatedBy: 'user-1' })
}

function mountForm(extra: Record<string, unknown> = {}) {
  return mount(ItemForm, {
    props: {
      listId: 'l1',
      groupId: 'g1',
      listName: 'Supermarkt',
      ...extra,
    },
    global: { plugins: [createAppI18n(['de'], null)] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  ctx = createFakeStores({ userId: 'user-1', autoOutbox: true })
  itemsService = ctx.services.items
  itemsService.create.mockImplementation((_listId, request) =>
    Promise.resolve(item(request.id!, request.name)),
  )
})

describe('ItemForm', () => {
  it('has the field "Kategorie" only for a list grouped on this device', () => {
    expect(mountForm({ initialName: 'Eier' }).text()).not.toContain('Kategorie')
    expect(mountForm({ initialName: 'Eier', grouped: true }).text()).toContain('Kategorie')
  })

  it('drops an unsaved category when the list is no longer grouped', async () => {
    const wrapper = mountForm({ initialName: 'Eier', grouped: true })
    await wrapper.get('button[aria-expanded]').trigger('click')
    await wrapper
      .findAll('[aria-pressed]')
      .find((b) => b.text() === 'Vorrat')!
      .trigger('click')

    await wrapper.setProps({ grouped: false })
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledOnce()
    expect(ctx.services.suggestions.setCategory).not.toHaveBeenCalled()
  })

  it('names the item in the field "Kategorie" as someone else renamed it', async () => {
    const wrapper = mountForm({ item: item('i1', 'Tomaten'), grouped: true })
    await wrapper.setProps({ item: item('i1', 'Dosentomaten') })
    await wrapper.get('button[aria-expanded]').trigger('click')

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Tomaten')
    expect(wrapper.text()).toContain('Gilt für „Dosentomaten“')
  })

  it('empties the category and closes its choices after "Hinzufügen"', async () => {
    ctx.services.suggestions.setCategory.mockImplementation((_groupId, request) =>
      Promise.resolve(
        makeSuggestion({ name: request.name, category: 'pantry', categoryClock: request.clock }),
      ),
    )
    const wrapper = mountForm({ grouped: true, stayAfterAdd: true })
    const field = () => wrapper.get('button[aria-expanded]')
    const choice = (name: string) =>
      wrapper.findAll('[aria-pressed]').find((b) => b.text() === name)!

    await wrapper.get('input').setValue('Muffinförmchen')
    await field().trigger('click')
    await choice('Vorrat').trigger('click')
    expect(field().text()).toContain('Vorrat · von Hand')

    await field().trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(ctx.services.suggestions.setCategory).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ name: 'Muffinförmchen', category: 'pantry' }),
    )
    expect(field().text()).toContain('Automatisch')
    expect(field().attributes('aria-expanded')).toBe('false')
  })

  it('opens by default when `open` is omitted', () => {
    const wrapper = mountForm({ initialName: 'Tomaten' })

    expect(wrapper.get('.meta').text()).toBe('Neu in Supermarkt')
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Tomaten')
  })

  it('emits close on cancel without saving', async () => {
    const wrapper = mountForm({ initialName: 'Tomaten' })

    await wrapper.get('.cancel').trigger('click')

    expect(wrapper.emitted('close')).toEqual([[]])
    expect(itemsService.create).not.toHaveBeenCalled()
  })

  it('emits close after saving', async () => {
    const wrapper = mountForm({ initialName: 'Brot' })

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it.each([
    [1, false],
    [0, true],
  ])('emits remove with keyboard flag (detail %s -> %s)', (detail, fromKeyboard) => {
    const wrapper = mountForm({ item: item('i1', 'Brot'), creatorName: 'Lena' })

    wrapper.get('.remove').element.dispatchEvent(new MouseEvent('click', { detail }))

    expect(wrapper.emitted('remove')).toEqual([[fromKeyboard]])
  })

  it('stays open after adding when asked to, empty and with the focus on the name', async () => {
    const wrapper = mountForm({ initialName: 'Brot', stayAfterAdd: true })
    await wrapper.setProps({ autofocus: false })
    document.body.append(wrapper.element)

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const name = wrapper.get('input').element as HTMLInputElement
    expect(itemsService.create).toHaveBeenCalledOnce()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(name.value).toBe('')
    expect(document.activeElement).toBe(name)
  })

  it('still closes after saving an edit when asked to stay after adding', async () => {
    itemsService.update.mockResolvedValue(item('i1', 'Vollkornbrot'))
    const wrapper = mountForm({ item: item('i1', 'Brot'), stayAfterAdd: true })

    await wrapper.get('input').setValue('Vollkornbrot')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('leaves out where the item goes and the autofocus when asked to', () => {
    const wrapper = mountForm({ hideMeta: true, autofocus: false })

    expect(wrapper.find('.meta').exists()).toBe(false)
    expect(wrapper.get('input').attributes('autofocus')).toBeUndefined()
  })

  it('prefills initialQuantity and initialUnit when creating a new item', async () => {
    const wrapper = mountForm({
      initialName: 'Milch',
      initialQuantity: 1.5,
      initialUnit: 'l',
    })

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Milch')
    expect((wrapper.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe(
      '1,5',
    )
    expect(wrapper.get('.unit--on').text()).toBe('l')

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        name: 'Milch',
        quantity: 1.5,
        unit: 'l',
      }),
    )
  })

  describe('autocomplete suggestions', () => {
    async function seedSuggestions() {
      ctx.services.suggestions.list.mockResolvedValue([
        makeSuggestion({ id: 's1', name: 'Hafermilch', quantity: 1.5, unit: 'l', useCount: 5 }),
        makeSuggestion({ id: 's2', name: 'Hefe', quantity: null, unit: null, useCount: 2 }),
      ])
      await ctx.stores.suggestions.load('g1')
    }

    it('fills name, quantity and unit in new mode when quantity is empty and closes the popover', async () => {
      await seedSuggestions()
      const wrapper = mountForm()
      const nameInput = wrapper.get('input')

      await nameInput.trigger('focus')
      await nameInput.setValue('haf')

      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)
      await wrapper.get('[role="option"]').trigger('click')
      await flushPromises()

      expect((nameInput.element as HTMLInputElement).value).toBe('Hafermilch')
      expect((wrapper.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe(
        '1,5',
      )
      expect(wrapper.get('.unit--on').text()).toBe('l')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    })

    it('does not overwrite an already-entered quantity', async () => {
      await seedSuggestions()
      const wrapper = mountForm({ initialQuantity: 3, initialUnit: 'pack' })
      const nameInput = wrapper.get('input')

      await nameInput.trigger('focus')
      await nameInput.setValue('haf')

      // Remembered quantity pill is hidden while the form already has a quantity.
      expect(wrapper.get('[role="option"]').find('.qty').exists()).toBe(false)

      await wrapper.get('[role="option"]').trigger('click')
      await flushPromises()

      expect((nameInput.element as HTMLInputElement).value).toBe('Hafermilch')
      expect((wrapper.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe(
        '3',
      )
      expect(wrapper.get('.unit--on').text()).toBe('Packung')
    })

    it('stays disabled in edit mode', async () => {
      await seedSuggestions()
      const wrapper = mountForm({ item: item('i1', 'Hafermilch') })
      const nameInput = wrapper.get('input')

      expect(nameInput.attributes('role')).toBeUndefined()
      await nameInput.trigger('focus')
      await nameInput.setValue('haf')

      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    })

    it('stops Escape on first press to close only the popover, then lets second Escape bubble', async () => {
      await seedSuggestions()
      const wrapper = mountForm()
      const nameInput = wrapper.get('input')
      const parentEsc = vi.fn()
      wrapper.element.addEventListener('keydown', (e: Event) => {
        if ((e as KeyboardEvent).key === 'Escape') parentEsc()
      })

      await nameInput.trigger('focus')
      await nameInput.setValue('haf')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

      nameInput.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      await flushPromises()

      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
      expect(parentEsc).not.toHaveBeenCalled()

      // Second Escape propagates so a wrapping dialog or card can close.
      nameInput.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      expect(parentEsc).toHaveBeenCalledOnce()
    })

    it('keeps the popover closed on focus when opened with a prefilled name until the user types or presses ArrowDown', async () => {
      await seedSuggestions()
      const wrapper = mountForm({ initialName: 'haf' })
      const nameInput = wrapper.get('input')

      await nameInput.trigger('focus')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)

      // Typing opens the popover.
      await nameInput.setValue('hafe')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

      // Dismissing and pressing ArrowDown reopens with the first option active.
      nameInput.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      await flushPromises()
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)

      await nameInput.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.find('[role="listbox"]').exists()).toBe(true)
      expect(wrapper.get('[role="option"]').attributes('aria-selected')).toBe('true')
    })

    it('fills fields on ArrowDown + Enter without submitting the form', async () => {
      await seedSuggestions()
      const wrapper = mountForm()
      const nameInput = wrapper.get('input')

      await nameInput.trigger('focus')
      await nameInput.setValue('haf')
      await nameInput.trigger('keydown', { key: 'ArrowDown' })

      const enterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      nameInput.element.dispatchEvent(enterEvent)
      await flushPromises()

      expect(enterEvent.defaultPrevented).toBe(true)
      expect(itemsService.create).not.toHaveBeenCalled()
      expect((nameInput.element as HTMLInputElement).value).toBe('Hafermilch')
      expect((wrapper.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe(
        '1,5',
      )
      expect(wrapper.get('.unit--on').text()).toBe('l')
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    })
  })
})
